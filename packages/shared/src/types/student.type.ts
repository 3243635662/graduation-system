/** 学生激活码发送目标：可指定班级，或指定具体学生档案 ID（两者不能同时指定） */
export interface SendStudentActivationInput {
  classIds?: string[]
  profileIds?: string[]
}

/** 单个学生激活码发送失败原因 */
export interface SendStudentActivationError {
  studentNo: string
  reason: string
}

/** 学生激活码发送结果 */
export interface SendStudentActivationResult {
  total: number
  sent: number
  failed: number
  errors: SendStudentActivationError[]
}

export interface SendPersonnelActivationInput {
  profileIds?: string[]
}

export interface SendPersonnelActivationError {
  employeeNo: string
  reason: string
}

export interface SendPersonnelActivationResult {
  total: number
  sent: number
  failed: number
  errors: SendPersonnelActivationError[]
}
