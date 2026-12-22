import fs from 'node:fs'
import tls from 'node:tls'

// The local server uses the self-signed web-app/ssl/cert.tmp.pem (issued for
// localhost and 127.0.0.1). Trust it in this process, next to the system CAs.
export default function trustCertificate(certFile) {
  tls.setDefaultCACertificates([
    ...tls.getCACertificates('default'),
    fs.readFileSync(certFile, 'utf8')
  ])
}
