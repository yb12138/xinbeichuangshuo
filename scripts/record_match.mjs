#!/usr/bin/env node
// Records one whole 3v3 match from a running test-mode server, as seen by one
// human seat, into JSON lines: {"t": msSinceStart, "msg": {"Cmd": ..., "Data": ...}}.
// Needs Node 22 (global fetch and WebSocket), no packages.
import { writeFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'

const CAMPS = ['Blue', 'Blue', 'Blue', 'Red', 'Red', 'Red']
const HELP = `录制一场完整的 3v3 测试对局（真人席位挂机，由服务端超时代打，其余为机器人）。

前提：后端以测试模式运行
  STARCUP_TEST_MODE=1 go run ./cmd/server

用法：
  node scripts/record_match.mjs --roles berserker,saintess,blade_master,sealer,magical_girl,assassin --out match.jsonl.gz

参数：
  --backend <url>        后端地址，默认 http://127.0.0.1:8080
  --roles <6 个角色 id>   逗号分隔，前 3 个蓝方（第 1 个为录制视角）、后 3 个红方
  --out <file>           输出文件；以 .gz 结尾时写 gzip，默认 match.jsonl
  --max-seconds <n>      最长录制秒数，默认 3600（机器人保持正常节奏，一局约 10 到 25 分钟）
  --max-messages <n>     最多录制消息数，默认 50000
  --decision-ms <n>      真人席位每次决策的时限，默认 300
  --first-turn <who>     human 或机器人序号 0-4；默认按正式规则随机先手
  --full                 每条消息原样保留（体积约为默认的十倍，见下）

每条服务端消息都会录下。唯一的改动：全部角色的静态资料表（约 72 KB，协议里的可选字段
characters）随每次 SyncState 重复下发，默认只在第一次出现时保留。

退出码：0 录到终局；2 到达上限仍未结束（已录内容照常写出）；1 出错。`

const { values: options } = parseArgs({
  options: {
    backend: { type: 'string', default: 'http://127.0.0.1:8080' },
    roles: { type: 'string' },
    out: { type: 'string', default: 'match.jsonl' },
    'max-seconds': { type: 'string', default: '3600' },
    'max-messages': { type: 'string', default: '50000' },
    'decision-ms': { type: 'string', default: '300' },
    'first-turn': { type: 'string', default: '' },
    full: { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
})

function positive(name) {
  const value = Number(options[name])
  if (!Number.isInteger(value) || value <= 0) throw new Error(`--${name} 必须是正整数`)
  return value
}

async function createMatch(backend, roles) {
  const players = roles.map((role, index) => ({
    name: index === 0 ? '录制视角' : `机器人${index}`,
    camp: CAMPS[index],
    char_role: role,
  }))
  const health = await fetch(`${backend}/api/health`).catch(() => undefined)
  if (!health?.ok) throw new Error(`后端未就绪：${backend}（见 --help）`)
  const response = await fetch(`${backend}/api/test/setup-scenario`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      human_player: players[0],
      bot_players: players.slice(1),
      setup: {
        first_turn_player: options['first-turn'],
        bots_paused: false,
        decision_ms: positive('decision-ms'),
        cheats: [],
      },
    }),
  })
  if (response.status === 404) throw new Error('测试接口不可用：后端需要以 STARCUP_TEST_MODE=1 启动')
  if (!response.ok) throw new Error(`创建对局失败：HTTP ${response.status} ${await response.text()}`)
  return { ...await response.json(), name: players[0].name }
}

function gameResultOf(message) {
  if (message.Cmd === 'SyncState') return message.Data.game_result
  if (message.Cmd !== 'NotifyTimeline' || message.Data.is_replay) return undefined
  return message.Data.events?.find(event => event.game_result)?.game_result
}

// Removes the constant character table from every message but the first that carries it.
function createSlimmer() {
  let known
  return (raw, message) => {
    const table = message.Data?.characters
    if (options.full || !table) return raw
    const text = JSON.stringify(table)
    if (text !== known) {
      known = text
      return raw
    }
    delete message.Data.characters
    return JSON.stringify(message)
  }
}

function record(url, roles) {
  const maxMessages = positive('max-messages')
  const slim = createSlimmer()
  return new Promise((resolve, reject) => {
    const start = performance.now()
    const lines = []
    const stats = { byCmd: {}, events: 0, missingEvents: 0, result: undefined, stopped: '' }
    let lastEvent = 0
    let settle

    const socket = new WebSocket(url)
    const limit = setTimeout(() => finish('max-seconds'), positive('max-seconds') * 1000)
    function finish(reason) {
      if (stats.stopped) return
      stats.stopped = reason
      stats.seconds = Math.round((performance.now() - start) / 1000)
      clearTimeout(limit)
      clearTimeout(settle)
      // The recorded seat hosts the room. Closing it also ends the bots' turns.
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ Cmd: 'RoomAction', Data: { action: 'dissolve_room' } }))
      }
      socket.close()
      resolve({ lines, stats })
    }

    socket.addEventListener('message', ({ data }) => {
      if (stats.stopped) return
      const at = Math.round(performance.now() - start)
      const message = JSON.parse(data)
      if (message.Cmd === 'RoomEvent' && message.Data.action === 'assigned') {
        const known = new Set(message.Data.characters.map(character => character.id))
        const unknown = roles.filter(role => !known.has(role))
        if (unknown.length > 0) {
          reject(new Error(`未知角色：${unknown.join(', ')}\n可用角色：${[...known].join(', ')}`))
          finish('unknown-role')
          return
        }
      }
      lines.push(`{"t":${at},"msg":${slim(data, message)}}`)
      stats.byCmd[message.Cmd] = (stats.byCmd[message.Cmd] || 0) + 1
      if (message.Cmd === 'NotifyTimeline') {
        // The server drops messages for a client that cannot keep up; ids would then skip.
        const { seq_start: first, seq_end: last, is_replay: replayed, events } = message.Data
        if (!replayed) {
          stats.events += events.length
          if (lastEvent) stats.missingEvents += Math.abs(first - lastEvent - 1)
        }
        lastEvent = last
      }
      const result = gameResultOf(message)
      if (result) {
        stats.result ??= result
        // The final state still follows the decisive event: stop once it is quiet.
        clearTimeout(settle)
        settle = setTimeout(() => finish('game-end'), 1000)
      } else if (lines.length >= maxMessages) {
        finish('max-messages')
      }
    })
    socket.addEventListener('error', event => reject(new Error(`WebSocket 错误：${event.message || url}`)))
    socket.addEventListener('close', () => finish('connection-closed'))
  })
}

async function main() {
  if (options.help) {
    console.log(HELP)
    return
  }
  const roles = (options.roles || '').split(',').map(role => role.trim()).filter(Boolean)
  if (roles.length !== 6 || new Set(roles).size !== 6) throw new Error('--roles 需要 6 个不重复的角色 id（见 --help）')

  const backend = options.backend.replace(/\/+$/, '')
  const match = await createMatch(backend, roles)
  const url = new URL(`${backend.replace(/^http/, 'ws')}/ws`)
  url.search = new URLSearchParams({ room: match.room_code, name: match.name, player_id: match.human_player_id }).toString()
  const { lines, stats } = await record(url, roles)

  const text = `${lines.join('\n')}\n`
  const file = options.out.endsWith('.gz') ? gzipSync(text, { level: 9 }) : Buffer.from(text)
  await mkdir(dirname(options.out), { recursive: true })
  await writeFile(options.out, file)
  console.log(JSON.stringify({
    out: options.out,
    bytes: file.length,
    raw_bytes: Buffer.byteLength(text),
    messages: lines.length,
    by_cmd: stats.byCmd,
    timeline_events: stats.events,
    missing_event_ids: stats.missingEvents,
    seconds: stats.seconds,
    stopped: stats.stopped,
    result: stats.result,
    roles,
  }, null, 2))
  if (stats.stopped !== 'game-end') {
    console.error(`未录到终局（${stats.stopped}）`)
    process.exitCode = 2
  }
}

main().catch(error => {
  console.error(error.message || error)
  process.exitCode = 1
})
