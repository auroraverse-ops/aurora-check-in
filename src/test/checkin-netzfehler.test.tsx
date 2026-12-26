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
