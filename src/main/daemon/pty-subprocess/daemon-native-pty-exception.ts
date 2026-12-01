const NATIVE_PTY_ERROR_CODE_PATTERN = /\b(?:EIO|EPIPE|EBADF|ENXIO|EAGAIN)\b/
const NATIVE_PTY_MESSAGE_PATTERN =
  /^(?:Pty process exited|Invalid pty handle|Cannot resize a pty that has already exited|ioctl\(2\) failed(?:, (?:EBADF|EFAULT|EINVAL|ENOTTY))?)$/i
const NODE_PTY_STACK_PATTERN = /\bnode-pty[\\/]/i

export function isNativePtyException(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== 'Error') {
    return false
  }
  const code = 'code' in error && typeof error.code === 'string' ? error.code : null
  return (
    NATIVE_PTY_MESSAGE_PATTERN.test(error.message) ||
    (NODE_PTY_STACK_PATTERN.test(error.stack ?? '') &&
      NATIVE_PTY_ERROR_CODE_PATTERN.test(code ?? error.message))
  )
}

// Name and message alone could not say which stream failed in #33350; keep the error's origin.
export function uncaughtExceptionLogDetails(error: unknown): Record<string, unknown> {
  if (!(error instanceof Error)) {
    return { message: String(error) }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: optional system-error properties are only read after the Error instance check above.
  const systemError = error as Error & { code?: unknown; syscall?: unknown }
  return {
    name: error.name,
    message: error.message,
    code: systemError.code,
    syscall: systemError.syscall,
    stack: error.stack
  }
}
