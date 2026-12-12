import { createHttpError } from './http.js'

// Text a person typed: nothing sent counts as empty, anything else than a string is a bad request.
// Calling .trim() straight on the body would turn a number or an object into a server error.
export function optionalText(value, label) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw createHttpError(400, `${label} phải là chuỗi ký tự.`)
  return value
}
