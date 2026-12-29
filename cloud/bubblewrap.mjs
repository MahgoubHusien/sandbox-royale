import { createHash } from 'node:crypto'

// https://packages.debian.org/bookworm/amd64/bubblewrap/download
const url = 'https://security.debian.org/debian-security/pool/updates/main/b/bubblewrap/bubblewrap_0.12.0-1~deb12u1_amd64.deb'
const digest = '08b08c593add4c5510f0198e4478b8a6aeff36df227d33d92bbf8317a4e22723'

// Download once before provisioning. Never execute or unpack the archive here.
export async function downloadBubblewrap(request = fetch) {
  const response = await request(url, { redirect: 'error', signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw Error('Download failed')
  const chunks = []
  let bytes = 0
  for await (const chunk of response.body) {
    bytes += chunk.length
    if (bytes > 128 * 1024) throw Error('Oversized archive')
    chunks.push(chunk)
  }
  const data = Buffer.concat(chunks)
  if (createHash('sha256').update(data).digest('hex') !== digest) throw Error('Checksum mismatch')
  return data.toString('base64')
}
