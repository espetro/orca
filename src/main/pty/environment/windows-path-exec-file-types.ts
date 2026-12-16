// scriptc: the wide child_process types have no lowering; these are the callback shapes the path reader uses.
export type ExecFile = (
  executable: string,
  args: string[],
  options: { encoding: 'utf8'; timeout: number; windowsHide: boolean },
  callback: (error: unknown, stdout: string | Buffer) => void
) => void
export type ExecFileSync = (
  executable: string,
  args: string[],
  options: { encoding: 'utf8'; timeout: number; windowsHide: boolean }
) => string | Buffer
