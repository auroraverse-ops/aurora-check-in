// Gemessen am 26.12.2026 auf dem Tablet-Format: Ohne Netz stand „Load failed“ im Check-in. Alle Angaben erfunden.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import CheckInFormDynamic from '../components/CheckInFormDynamic'
import { fetchCheckinConfig, submitCheckin, type CheckinConfig } from '../lib/checkin-config'

afterEach(() => { vi.unstubAllGlobals() })

describe('Check-in ohne Netz', () => {
  it.each(['Load failed', 'Failed to fetch'])('meldet „%s“ auf Deutsch, beim Laden und beim Absenden', async (text) => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError(text)))
    await expect(submitCheckin('https://example.invalid', 'z', { a: 1 })).rejects.toThrow('Keine Verbindung.')
    await expect(fetchCheckinConfig('probe')).rejects.toThrow('Keine Verbindung.')
  })

  it('verwendet beim zweiten Versuch mit denselben Angaben dieselbe Kennung', async () => {
    const holen = vi.fn().mockRejectedValueOnce(new TypeError('Load failed'))
      .mockResolvedValue({ ok: true, json: async () => ({ ok: true }) })
    vi.stubGlobal('fetch', holen)
    await expect(submitCheckin('https://example.invalid', 'z', { b: 2 })).rejects.toThrow()
    await submitCheckin('https://example.invalid', 'z', { b: 2 })
    const kennung = (i: number) => JSON.parse(holen.mock.calls[i][1].body).request_id
    expect(kennung(0)).toBeTruthy()
    expect(kennung(1)).toBe(kennung(0))
  })
})

// CHECKIN-ANTWORT-KAPUTT-2712: Der erste Versuch kann angekommen sein, eine neue Kennung legte einen zweiten Check-in an.
describe('Antwort unbrauchbar', () => {
  const kennungen = (holen: ReturnType<typeof vi.fn>) => holen.mock.calls.map((c) => JSON.parse(c[1].body).request_id)
  const gut = () => new Response('{"ok":true}', { status: 200 })

  it.each([
    ['504 mit Fehlerseite', '<html>Gateway</html>', 504],
    ['abgeschnittene Antwort', '{"ok":', 200],
    ['leere Antwort', '', 200],
  ])('%s: deutscher Satz und dieselbe Kennung beim zweiten Tipp', async (name, inhalt, status) => {
    const holen = vi.fn().mockResolvedValueOnce(new Response(inhalt, { status })).mockResolvedValueOnce(gut())
    vi.stubGlobal('fetch', holen)
    await expect(submitCheckin('https://example.invalid', 'z', { name })).rejects.toThrow('kann trotzdem angekommen sein')
    await expect(submitCheckin('https://example.invalid', 'z', { name })).resolves.toEqual({ ok: true })
    const [erste, zweite] = kennungen(holen)
    expect(erste).toBeTruthy()
    expect(zweite).toBe(erste)
  })

  it('nimmt nach Erfolg oder Ablehnung eine neue Kennung und zeigt den Satz des Servers', async () => {
    const holen = vi.fn().mockResolvedValueOnce(new Response('{"error":"Zu viele Check-ins","code":"x"}', { status: 429 }))
      .mockImplementation(async () => gut())
    vi.stubGlobal('fetch', holen)
    await expect(submitCheckin('https://example.invalid', 'z', { c: 3 })).rejects.toMatchObject({ message: 'Zu viele Check-ins', status: 429, code: 'x' })
    await submitCheckin('https://example.invalid', 'z', { c: 3 })
    await submitCheckin('https://example.invalid', 'z', { c: 3 })
    expect(new Set(kennungen(holen)).size).toBe(3)
  })

  it('endet auch, wenn der Inhalt der Antwort nie kommt', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal('fetch', vi.fn(async (_ziel: string, { signal }: { signal: AbortSignal }) => ({
        ok: true, status: 200,
        json: () => new Promise((_, fehler) => signal.addEventListener('abort', () => fehler(new DOMException('ab', 'AbortError')))),
      })))
      const ende = expect(submitCheckin('https://example.invalid', 'z', { d: 4 })).rejects.toThrow('antwortet gerade nicht')
      await vi.advanceTimersByTimeAsync(30_100)
      await ende
    } finally {
      vi.useRealTimers()
    }
  }, 3000)

  it('meldet eine unlesbare Antwort beim Laden auf Deutsch', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>', { status: 200 })))
    await expect(fetchCheckinConfig('probe')).rejects.toThrow('konnte gerade nicht geladen werden')
  })
})

describe('Gesperrter Absendeknopf', () => {
  const einstellungen = {
    tenant_name: 'Optik Probe', tenant_slug: 'probe', fields: {},
    consent: {
      modell: 'v3', verfuegbar: true, grund: null, kanaele: ['email'], whatsapp_option: false,
      versorgung: { version: 1, wortlaut: 'Versorgung', detailtext: null, hash: 'a' },
      kontakt: { version: 1, wortlaut: 'Kontakt', detailtext: null, hash: 'k' }, datenschutzhinweise: null,
    },
  } as unknown as CheckinConfig

  it('sagt, was fehlt, und verschwindet mit dem Haken', async () => {
    render(<CheckInFormDynamic config={einstellungen} onSubmit={vi.fn()} />)
    const hinweis = 'Bitte bestätige oben zuerst die Einwilligung zur Versorgung.'
    expect(screen.getByText(hinweis)).toBeInTheDocument()
    await act(async () => { fireEvent.click(document.getElementById('consent-versorgung')!) })
    expect(screen.queryByText(hinweis)).toBeNull()
  })
})
