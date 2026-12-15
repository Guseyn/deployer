// Restarts the deployer's worker (everything worker.js imports) without stopping the primary.
// Running jobs (SSH, droplet setup...) are interrupted, so do it when nothing is running.
import fs from 'fs/promises'

try {
  const primaryProcessId = Number((await fs.readFile('primary.pid', 'utf-8')).trim())
  process.kill(primaryProcessId, 'SIGUSR1')
  console.log(`[OK] Sent SIGUSR1 to the primary process (pid: ${primaryProcessId}).`)
} catch (error) {
  console.error('[ERR] The deployer is not running (start it with npm start).', error.message)
  process.exit(1)
}
