import inspector from 'node:inspector'

export function activeInspectorUrl(): string | undefined {
  return inspector.url()
}
