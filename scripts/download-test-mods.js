// Downloads the mod archives used for testing. Needs a Nexus Premium key in NEXUS_API_KEY;
// the key is only sent to api.nexusmods.com and never printed.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const { pipeline } = require('stream/promises')

// [mod id, file id], about 300 MB in total
const FILES = [[16, 20], [16, 21], [16, 22], [16, 23], [49, 193], [49, 77],
  [55, 105], [55, 108], [55, 110], [74, 162], [21, 29], [11, 17]]
const out = path.join(process.env.USERPROFILE, 'Downloads', 'gAMES', 'Jade Empire mods')

// a variable set after this process started is only in the registry yet
const key = process.env.NEXUS_API_KEY || execFileSync('powershell', ['-NoProfile', '-Command',
  "[Environment]::GetEnvironmentVariable('NEXUS_API_KEY','User')"], { encoding: 'utf8' }).trim()

async function main () {
  if (!key) throw new Error('NEXUS_API_KEY is not set')
  fs.mkdirSync(out, { recursive: true })
  for (const [mod, file] of FILES) {
    const api = `https://api.nexusmods.com/v1/games/jadeempire/mods/${mod}/files/${file}/download_link.json`
    const answer = await fetch(api, { headers: { apikey: key } })
    if (!answer.ok) throw new Error(`mod ${mod} file ${file}: Nexus answered ${answer.status}`)
    const [{ URI }] = await answer.json()
    const name = path.basename(decodeURIComponent(new URL(URI).pathname))
    const target = path.join(out, name)
    if (fs.existsSync(target)) { console.log('already there:', name); continue }
    const download = await fetch(URI)
    if (!download.ok) throw new Error(`${name}: download answered ${download.status}`)
    await pipeline(download.body, fs.createWriteStream(target + '.part'))
    fs.renameSync(target + '.part', target)
    console.log('downloaded:', name)
  }
}

main().catch(err => { console.error(err.message); process.exitCode = 1 })
