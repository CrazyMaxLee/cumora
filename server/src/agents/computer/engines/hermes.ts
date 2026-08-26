import { spawn } from 'node:child_process'
import { access, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  EngineAdapter, EngineClassifyArgs, EngineClassifyResult, EngineId, EnginePersona,
  EngineProbeArgs, EngineRunArgs, EngineRunResult, EngineWakeProbeArgs, EngineWakeProbeResult,
} from '../engine.js'

const DOCTOR_PROMPT = 'Connectivity check. Reply with exactly: OK'

function extraArgs(): string[] {
  return (process.env.CUMORA_HERMES_ARGS ?? '').trim().split(/\s+/).filter(Boolean)
}

/** Reasoning tiers are deliberately model-specific: reserve expensive thinking
 * for the roles that need it and keep high-frequency work responsive. */
function reasoningForModel(model: string | null | undefined): string | null {
  switch (model?.toLowerCase()) {
    case 'gpt-5.6-luna': return 'low'
    case 'gpt-5.6-terra': return 'medium'
    case 'gpt-5.6-sol': return 'high'
    case 'gpt-5.5': return 'medium'
    case 'claude-sonnet-4-6': return 'medium'
    case 'claude-opus-4-6-thinking': return 'high'
    case 'gemini-3.7-flash-high': return 'high'
    case 'gemini-pro-agent': return 'high'
    default: return null
  }
}

async function exists(path: string): Promise<boolean> {
  try { await access(path); return true } catch { return false }
}

/** Hermes' documented scripted one-shot mode is `hermes -z <prompt>`.
 * It deliberately preserves the operator's ~/.hermes config and credentials;
 * only the cwd is isolated per Cumora agent. */
function invoke(prompt: string, cwd: string, env: NodeJS.ProcessEnv, signal: AbortSignal, onLog?: (line: string) => void, model?: string | null): Promise<EngineRunResult & { text: string }> {
  const overrides = extraArgs()
  const args = ['-z', prompt, '--yolo', ...overrides]
  if (model && model.toLowerCase() !== 'local' && !overrides.includes('--model') && !overrides.includes('-m')) args.push('--model', model)
  const reasoning = reasoningForModel(model)
  if (reasoning && !overrides.includes('--reasoning')) args.push('--reasoning', reasoning)
  return new Promise((resolve) => {
    const child = spawn('hermes', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    const out: string[] = [], err: string[] = []
    const log = (line: string, target: string[]) => { const clean = line.replace(/\r/g, '').trim(); if (clean) { target.push(clean); onLog?.(clean) } }
    child.stdout.on('data', (buf: Buffer) => buf.toString('utf8').split('\n').forEach((line) => log(line, out)))
    child.stderr.on('data', (buf: Buffer) => buf.toString('utf8').split('\n').forEach((line) => log(line, err)))
    const abort = () => child.kill('SIGTERM')
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    child.on('error', (e) => resolve({ exitCode: 1, error: e.message, text: out.join('\n') }))
    child.on('close', (code) => {
      signal.removeEventListener('abort', abort)
      const text = out.join('\n')
      resolve({ exitCode: code ?? 1, error: code === 0 ? undefined : (err.join('\n') || text || `hermes exited ${code}`), text })
    })
  })
}

export class HermesAdapter implements EngineAdapter {
  readonly id: EngineId = 'hermes'
  readonly bin = 'hermes'

  async seedHome(home: string, persona: EnginePersona): Promise<void> {
    await Promise.all(['memory', 'notes', 'workspace'].map((d) => mkdir(join(home, d), { recursive: true })))
    const agents = join(home, 'AGENTS.md')
    await writeFile(agents, `# ${persona.name}\n\nRole: ${persona.role ?? 'Agent'}\n\n${persona.systemPrompt ?? ''}\n`, 'utf8')
    const memory = join(home, 'memory', 'MEMORY.md')
    if (!(await exists(memory))) await writeFile(memory, '# Memory index\n', 'utf8')
  }

  async run(args: EngineRunArgs): Promise<EngineRunResult> {
    return invoke(args.prompt, args.home, args.env, args.signal, args.onLog, args.model)
  }

  async classify(args: EngineClassifyArgs): Promise<EngineClassifyResult> {
    return invoke(args.prompt, args.cwd, args.env, args.signal, args.onLog, args.model)
  }

  async probe(args: EngineProbeArgs): Promise<EngineClassifyResult> {
    return invoke(DOCTOR_PROMPT, args.cwd, args.env, args.signal, undefined, args.tier === 'small' ? args.env.CUMORA_TRIAGE_MODEL ?? null : null)
  }

  async probeWake(_args: EngineWakeProbeArgs): Promise<EngineWakeProbeResult> {
    return { ok: true, detail: '', skipped: true }
  }
}
