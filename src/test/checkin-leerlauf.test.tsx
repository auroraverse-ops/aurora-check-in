// CI-02 und CI-11 (Aurora-Tiefenprüfung Termin, 24.12.2026): Das Formular bleibt beim Erneuern der Einstellungen stehen,
// ein verlassenes Formular leert sich am Ladentablet. Alle Angaben erfunden.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import CheckinPage from '../pages/CheckinPage'
import { Toaster } from '../components/ui/toaster'
import { CheckinSubmitError, fetchCheckinConfig, submitCheckin, type CheckinConfig } from '../lib/checkin-config'

vi.mock('../lib/checkin-config', async (original) => ({
  ...(await original<typeof import('../lib/checkin-config')>()),
  fetchCheckinConfig: vi.fn(),
  submitCheckin: vi.fn(),
}))

const MIN = 60 * 1000
const einstellungen = (hash = 'a'): CheckinConfig => ({
  tenant_name: 'Optik Probe', tenant_slug: 'probe', filiale_name: null, filiale_id: null, logo_url: null,
  welcome_text: 'Willkommen', fields: { hobbys: false, beschwerden: false, bildschirmzeit: false }, primary_color: null,
  submit_url: 'https://example.invalid/submit', submit_token: 'zeichen', token_expires_at: 0,
  consent: {
    modell: 'v3', verfuegbar: true, grund: null, kanaele: ['email'], whatsapp_option: false,
    versorgung: { version: 1, wortlaut: 'Versorgung', detailtext: null, hash },
    kontakt: { version: 1, wortlaut: 'Kontakt', detailtext: null, hash: 'k' }, datenschutzhinweise: null,
  },
})

async function oeffnen(zusatz = '') {
  window.history.replaceState({}, '', `/probe${zusatz}`)
  render(<MemoryRouter initialEntries={['/probe']}><Routes><Route path="/:tenant" element={<CheckinPage />} /></Routes></MemoryRouter>)
  await act(async () => { await vi.advanceTimersByTimeAsync(0) })
}
const vor = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms) })
const vorname = () => document.getElementById('vorname') as HTMLInputElement
const tippe = (wert: string) => fireEvent.input(vorname(), { target: { value: wert } })
const haken = () => document.getElementById('consent-versorgung')!

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(fetchCheckinConfig).mockReset().mockResolvedValue(einstellungen())
  vi.mocked(submitCheckin).mockReset()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('CI-02: Einstellungen erneuern', () => {
  it('lässt das Formular nach 12 Minuten stehen und erneuert trotzdem', async () => {
    await oeffnen('?geraet=handy')
    tippe('Dora')
    fireEvent.click(haken())
    await vor(12 * MIN + 100)
    expect(fetchCheckinConfig).toHaveBeenCalledTimes(2)
    expect(vorname().value).toBe('Dora')
    expect(haken()).toHaveAttribute('aria-checked', 'true')
  })

  it('behält das Formular auch, wenn das Erneuern scheitert, und versucht es nach einer Minute wieder', async () => {
    await oeffnen('?geraet=handy')
    tippe('Dora')
    vi.mocked(fetchCheckinConfig).mockRejectedValueOnce(new Error('kein Netz'))
    await vor(12 * MIN + 100)
    expect(vorname().value).toBe('Dora')
    expect(fetchCheckinConfig).toHaveBeenCalledTimes(2)
    await vor(MIN + 100)
    expect(fetchCheckinConfig).toHaveBeenCalledTimes(3)
  })

  it('löst Haken, wenn sich der Einwilligungstext geändert hat, behält aber die Angaben', async () => {
    await oeffnen('?geraet=handy')
    tippe('Dora')
    fireEvent.click(haken())
    vi.mocked(fetchCheckinConfig).mockResolvedValue(einstellungen('neu'))
    await vor(12 * MIN + 100)
    expect(haken()).toHaveAttribute('aria-checked', 'false')
    expect(vorname().value).toBe('Dora')
  })

  it('zeigt nach gelungenem stillem Erneuern wieder das Formular statt der alten Fehlerseite', async () => {
    const gesperrt = einstellungen()
    vi.mocked(fetchCheckinConfig).mockResolvedValue({ ...gesperrt, consent: { ...gesperrt.consent!, verfuegbar: false } })
    await oeffnen()
    vi.mocked(fetchCheckinConfig).mockRejectedValueOnce(new Error('kein Netz')).mockResolvedValue(einstellungen())
    await act(async () => { fireEvent.click(screen.getByText('Erneut versuchen')); await vi.advanceTimersByTimeAsync(0) })
    expect(vorname()).toBeNull()
    await vor(12 * MIN + 100)
    expect(screen.queryByText('kein Netz')).toBeNull()
    expect(vorname()).toBeInTheDocument()
  })
})

describe('CI-11: verlassenes Formular', () => {
  it('fragt nach 3 Minuten und leert 30 Sekunden später, auch halbe Geburtsdaten', async () => {
    await oeffnen()
    tippe('Dora')
    fireEvent.click(haken())
    const tag = document.querySelector<HTMLInputElement>('input[inputmode="numeric"]')!
    fireEvent.change(tag, { target: { value: '12' } })
    await vor(3 * MIN - 2000)
    expect(screen.queryByText('Noch da?')).toBeNull()
    await vor(4000)
    expect(screen.getByText('Noch da?')).toBeInTheDocument()
    expect(vorname().value).toBe('Dora')
    await vor(30 * 1000)
    expect(screen.queryByText('Noch da?')).toBeNull()
    expect(vorname().value).toBe('')
    expect(haken()).toHaveAttribute('aria-checked', 'false')
    expect(document.querySelector<HTMLInputElement>('input[inputmode="numeric"]')!.value).toBe('')
  })

  it('„Weiter ausfüllen“ behält die Angaben und startet die Zeit neu', async () => {
    await oeffnen()
    tippe('Dora')
    await vor(3 * MIN + 2000)
    fireEvent.click(screen.getByText('Weiter ausfüllen'))
    await vor(60 * 1000)
    expect(screen.queryByText('Noch da?')).toBeNull()
    expect(vorname().value).toBe('Dora')
  })

  it('wer weiter tippt, wird nicht gefragt; ein unberührtes Formular auch nicht', async () => {
    await oeffnen()
    await vor(5 * MIN)
    expect(screen.queryByText('Noch da?')).toBeNull()
    for (const w of ['D', 'Do', 'Dor']) { tippe(w); await vor(2 * MIN) }
    expect(screen.queryByText('Noch da?')).toBeNull()
    expect(vorname().value).toBe('Dor')
  })

  it('am eigenen Handy passiert nichts, und es gibt keinen Knopf „Neu beginnen“', async () => {
    await oeffnen('?geraet=handy')
    tippe('Dora')
    await vor(10 * MIN)
    expect(vorname().value).toBe('Dora')
    expect(screen.queryByText('Neu beginnen')).toBeNull()
  })

  it('wacht das Tablet nach Ablauf auf, leert schon die erste Berührung', async () => {
    await oeffnen()
    tippe('Dora')
    vi.setSystemTime(Date.now() + 10 * MIN) // Uhr läuft weiter, Zeitgeber nicht
    fireEvent.pointerDown(document.body)
    expect(vorname().value).toBe('')
  })

  it('die Eingabetaste im Dialog löscht nichts: „Weiter ausfüllen“ ist vorgewählt', async () => {
    await oeffnen()
    tippe('Dora')
    await vor(3 * MIN + 2000)
    expect(document.activeElement).toHaveTextContent('Weiter ausfüllen')
  })

  it('„Neu beginnen“ fragt nach und leert', async () => {
    await oeffnen()
    tippe('Dora')
    fireEvent.click(screen.getByText('Neu beginnen'))
    expect(vorname().value).toBe('Dora')
    fireEvent.click(screen.getByText('Angaben löschen'))
    expect(vorname().value).toBe('')
  })
})

async function ausfuellen() {
  const setze = (id: string, w: string) => fireEvent.input(document.getElementById(id)!, { target: { value: w } })
  fireEvent.click(screen.getByText('Frau'))
  setze('vorname', 'Dora'); setze('nachname', 'Probe'); setze('handy', '0000 1111'); setze('email', 'dora@example.invalid')
  const [t, m, j] = [...document.querySelectorAll<HTMLInputElement>('input[inputmode="numeric"]')]
  fireEvent.change(t, { target: { value: '12' } }); fireEvent.change(m, { target: { value: '03' } }); fireEvent.change(j, { target: { value: '1980' } })
  fireEvent.click(screen.getByText('Brille'))
  fireEvent.click(haken())
}
const absenden = () => act(async () => { fireEvent.submit(document.querySelector('form')!); await vi.advanceTimersByTimeAsync(0) })

it('veralteter Text beim Absenden (409): Angaben bleiben, Haken gelöst', async () => {
  await oeffnen('?geraet=handy')
  await ausfuellen()
  vi.mocked(submitCheckin).mockRejectedValueOnce(new CheckinSubmitError('veraltet', 409, 'consent_text_veraltet'))
  vi.mocked(fetchCheckinConfig).mockResolvedValue(einstellungen('neu'))
  await absenden()
  expect(submitCheckin).toHaveBeenCalledTimes(1)
  expect(vorname().value).toBe('Dora')
  expect(haken()).toHaveAttribute('aria-checked', 'false')
})

it.each([true, false])('Bildschirmzeit geht nur mit, wenn der Betrieb danach fragt (%s)', async (gefragt) => {
  const e = einstellungen()
  vi.mocked(fetchCheckinConfig).mockResolvedValue({ ...e, fields: { ...e.fields, bildschirmzeit: gefragt } })
  vi.mocked(submitCheckin).mockResolvedValue({ ok: true })
  await oeffnen('?geraet=handy')
  await ausfuellen()
  await absenden()
  const gesendet = vi.mocked(submitCheckin).mock.calls[0][2]
  if (gefragt) expect(gesendet.bildschirmzeit).toBe(10)
  else expect(gesendet).not.toHaveProperty('bildschirmzeit')
})

it('räumt die Fehlermeldung weg, sobald erneut abgesendet wird', async () => {
  render(<Toaster />)
  await oeffnen('?geraet=handy')
  await ausfuellen()
  const offen = () => document.querySelectorAll('li[data-state="open"]').length
  vi.mocked(submitCheckin).mockRejectedValueOnce(new CheckinSubmitError('Bitte sende ihn noch einmal ab', 504, null)).mockResolvedValue({ ok: true })
  await absenden()
  expect(offen()).toBe(1)
  await absenden()
  expect(screen.getByText(/Hallo Dora/)).toBeInTheDocument()
  expect(offen()).toBe(0)
})

it('lässt die Fehlermeldung stehen, bis der Kunde etwas tut', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    render(<Toaster />)
    await oeffnen('?geraet=handy')
    await ausfuellen()
    vi.mocked(submitCheckin).mockRejectedValueOnce(new CheckinSubmitError('Bitte noch einmal', 504, null))
    await absenden()
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000) })
    expect(document.querySelectorAll('li[data-state="open"]').length).toBe(1)
  } finally {
    vi.useRealTimers()
  }
})

it('räumt die Fehlermeldung auch mit „Neu beginnen“ weg', async () => {
  render(<Toaster />)
  await oeffnen()
  await ausfuellen()
  const offen = () => document.querySelectorAll('li[data-state="open"]').length
  vi.mocked(submitCheckin).mockRejectedValueOnce(new CheckinSubmitError('Bitte noch einmal', 504, null))
  await absenden()
  expect(offen()).toBe(1)
  fireEvent.click(screen.getByRole('button', { name: 'Neu beginnen' }))
  fireEvent.click(screen.getByRole('button', { name: 'Angaben löschen' }))
  expect(vorname().value).toBe('')
  expect(offen()).toBe(0)
})

it('sperrt das Formular, solange gesendet wird, und gibt es nach einem Fehler wieder frei', async () => {
  await oeffnen('?geraet=handy')
  await ausfuellen()
  let scheitern = (_: Error) => {}
  vi.mocked(submitCheckin).mockReturnValueOnce(new Promise((_, nein) => { scheitern = nein }))
  const gesperrt = () => document.querySelector('form')!.hasAttribute('inert')
  expect(gesperrt()).toBe(false)
  await absenden()
  expect(gesperrt()).toBe(true)
  await act(async () => { scheitern(new CheckinSubmitError('Bitte noch einmal', 504, null)) })
  expect(gesperrt()).toBe(false)
})
