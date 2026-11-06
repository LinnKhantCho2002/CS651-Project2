export class ApiError extends Error {
  constructor(status, code, message) {super(message); this.status = status; this.code = code;}
}
export function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);
  const status = error instanceof ApiError ? error.status : error.type === 'entity.too.large' ? 413 : error instanceof SyntaxError && 'body' in error ? 400 : 500;
  const code = error instanceof ApiError ? error.code : status === 413 ? 'PAYLOAD_TOO_LARGE' : status === 400 ? 'INVALID_JSON' : 'INTERNAL_ERROR';
  if (status >= 500) console.error(JSON.stringify({event: 'request_failed', method: req.method, path: req.path, code}));
  res.status(status).json({error: {code, message: error instanceof ApiError ? error.message : status === 400 ? 'Request body must be valid JSON.' : status === 413 ? 'Request is too large.' : 'The request could not be completed.'}});
}
