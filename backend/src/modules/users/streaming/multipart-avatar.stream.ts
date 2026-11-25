import type { Readable } from 'node:stream'

import { BadRequestException, PayloadTooLargeException } from '@nestjs/common'
import busboy from 'busboy'
import type { Request, Response } from 'express'

import { AVATAR_MAX_FILE_SIZE, AVATAR_STREAM_HIGH_WATER_MARK } from '../avatar-upload.constants.js'
import {
  type DetectedImageFormat,
  ImageMagicBytesTransform,
} from './image-magic-bytes.transform.js'

export interface StreamMultipartAvatarParams {
  req: Request
  res: Response
  onValidatedStream: (params: {
    stream: Readable
    format: DetectedImageFormat
    filename: string
    signal: AbortSignal
  }) => Promise<unknown>
}

/**
 * 使用 Busboy 直接解析 Express IncomingMessage 的 multipart 流，
 * 通过 ImageMagicBytesTransform 校验真实图片签名后，将流直接交给上游上传器。
 *
 * 全程不落盘、不拼接完整 Buffer，正确传播背压并在异常或客户端断开时立即销毁所有流。
 */
export async function streamMultipartAvatar<T>(params: {
  req: Request
  res: Response
  onValidatedStream: (input: {
    stream: Readable
    format: DetectedImageFormat
    filename: string
    signal: AbortSignal
  }) => Promise<T>
}): Promise<T> {
  const { req, res, onValidatedStream } = params
  const contentType = req.headers['content-type']

  if (
    typeof contentType !== 'string' ||
    !contentType.toLowerCase().includes('multipart/form-data')
  ) {
    throw new BadRequestException({
      code: 40001,
      data: null,
      message: '请求格式必须为 multipart/form-data',
    })
  }

  return new Promise<T>((resolve, reject) => {
    let settled = false
    let receivedImageFile = false
    let activeFileStream: Readable | null = null
    let activeTransform: ImageMagicBytesTransform | null = null
    let uploadPromise: Promise<T> | null = null

    const abortController = new AbortController()

    const bb = busboy({
      headers: req.headers,
      highWaterMark: AVATAR_STREAM_HIGH_WATER_MARK,
      limits: {
        files: 1,
        fileSize: AVATAR_MAX_FILE_SIZE,
        fields: 10,
        fieldSize: 1024,
      },
    })

    const cleanup = () => {
      req.off('aborted', onClientAbort)
      req.off('error', onReqError)
      res.off('close', onResponseClose)
      req.unpipe(bb)
    }

    const fail = (error: unknown) => {
      if (settled) return
      settled = true

      if (!abortController.signal.aborted) {
        abortController.abort(error)
      }

      if (activeFileStream && !activeFileStream.destroyed) {
        activeFileStream.destroy()
      }

      if (activeTransform && !activeTransform.destroyed) {
        activeTransform.destroy()
      }

      if (!bb.destroyed) {
        bb.destroy()
      }

      cleanup()
      reject(error)
    }

    const succeed = (value: T) => {
      if (settled) return
      settled = true
      cleanup()
      resolve(value)
    }

    const onClientAbort = () => {
      fail(
        new BadRequestException({
          code: 40000,
          data: null,
          message: '客户端已取消上传',
        }),
      )
    }

    const onResponseClose = () => {
      if (!res.writableFinished && !settled) {
        onClientAbort()
      }
    }

    const onReqError = (err: Error) => {
      fail(
        new BadRequestException({
          code: 40001,
          data: null,
          message: `请求流读取失败：${err.message}`,
        }),
      )
    }

    req.on('aborted', onClientAbort)
    req.on('error', onReqError)
    res.on('close', onResponseClose)

    bb.on('field', (fieldName) => {
      if (fieldName === 'image_url') {
        fail(
          new BadRequestException({
            code: 40001,
            data: null,
            message: '不支持通过 image_url 上传头像，请直接上传图片文件',
          }),
        )
      }
    })

    bb.on('filesLimit', () => {
      fail(
        new BadRequestException({
          code: 40001,
          data: null,
          message: '每次只能上传一个头像文件',
        }),
      )
    })

    bb.on('file', (fieldName, fileStream, info) => {
      if (fieldName !== 'image') {
        fileStream.resume()
        fail(
          new BadRequestException({
            code: 40001,
            data: null,
            message: '文件字段名必须为 image',
          }),
        )
        return
      }

      if (receivedImageFile) {
        fileStream.resume()
        fail(
          new BadRequestException({
            code: 40001,
            data: null,
            message: '每次只能上传一个头像文件',
          }),
        )
        return
      }

      receivedImageFile = true
      activeFileStream = fileStream

      const magicTransform = new ImageMagicBytesTransform(AVATAR_MAX_FILE_SIZE)
      activeTransform = magicTransform

      fileStream.on('limit', () => {
        fail(
          new PayloadTooLargeException({
            code: 41300,
            data: null,
            message: '头像文件大小不能超过 2MB',
          }),
        )
      })

      fileStream.on('error', (err) => {
        fail(err)
      })

      magicTransform.on('error', (err) => {
        fail(err)
      })

      magicTransform.on('validated', (format: DetectedImageFormat) => {
        if (settled) return

        const safeFilename = `avatar.${format.extension}`
        uploadPromise = onValidatedStream({
          stream: magicTransform,
          format,
          filename: info.filename?.trim() ? `avatar.${format.extension}` : safeFilename,
          signal: abortController.signal,
        })

        uploadPromise.then(
          (result) => succeed(result),
          (err) => fail(err),
        )
      })

      fileStream.pipe(magicTransform)
    })

    bb.on('error', () => {
      fail(
        new BadRequestException({
          code: 40001,
          data: null,
          message: '非法的 multipart 请求格式',
        }),
      )
    })

    bb.on('finish', () => {
      if (settled) return

      if (!receivedImageFile) {
        fail(
          new BadRequestException({
            code: 40001,
            data: null,
            message: '请上传头像图片文件（字段名 image）',
          }),
        )
        return
      }

      // 若文件流已结束但尚未触发 validated（例如空文件或 <12 字节），等待 magicTransform._flush 触发 error
      if (!uploadPromise && activeTransform && activeTransform.writableEnded) {
        return
      }
    })

    req.pipe(bb)
  })
}
