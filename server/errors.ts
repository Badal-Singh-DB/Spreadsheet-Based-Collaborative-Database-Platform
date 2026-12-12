export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export const invalid = (message: string): never => { throw new ApiError(422, message) }

export function object(input: unknown): Record<string, unknown> {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return invalid('Provide a JSON object.')
  return input as Record<string, unknown>
}

export function label(input: unknown, field: string, max = 80, required = true): string {
  if (typeof input !== 'string' || input.includes('\0') || input.trim().length > max || (required && !input.trim())) {
    return invalid(`${field} requires ${required ? '1' : '0'} to ${max} characters.`)
  }
  return input.trim()
}
