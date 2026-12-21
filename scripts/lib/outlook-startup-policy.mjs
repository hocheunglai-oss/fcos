export const startupContentSecurityPolicy = [
  "default-src 'none'",
  "script-src 'self' https://appsforoffice.microsoft.com https://res.cdn.office.net",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  "frame-src 'self' https://login.microsoftonline.com",
  "connect-src 'self' https://login.microsoftonline.com https://appsforoffice.microsoft.com https://res.cdn.office.net",
  "frame-ancestors https://outlook.cloud.microsoft https://outlook.office.com https://outlook.office365.com",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');
