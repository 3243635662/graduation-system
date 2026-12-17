<script setup lang="ts">
import { Button } from '@/components/ui/button'
import { useRouter } from 'vue-router'

const router = useRouter()

function handleClick() {
  void router.push('/auth/forgot-password')
}
</script>

<template>
  <Button type="button" variant="link" class="px-0 text-muted-foreground" @click="handleClick">
    {{ $t('forgotPassword') }}
  </Button>
</template>
