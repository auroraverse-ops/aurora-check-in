// Runtime-Konfiguration für die Check-in App.
// Lädt Tenant-spezifisches Branding + Submit-Token von der checkin-config Edge Function.
// Fallback: VITE_STANDORT + VITE_N8N_WEBHOOK_URL (für AKZ-Legacy-Standorte).

import { safeRandomUUID } from './crypto-safe'

/**
 * Einwilligungs-Architektur T5/T6 (Spec §5.5, §11.1, §13.1).
 *
 * Der Server liefert Wortlaut UND Hash je Text. Das Tablet zeigt genau diesen
 * Wortlaut an und schickt den Hash zurück — `checkin-submit` vergleicht gegen
 * die aktive Version und antwortet 409 `consent_text_veraltet`, wenn das Tablet
 * einen überholten Text im Cache hatte. Der Hash wird deshalb NIE clientseitig
 * neu berechnet: er ist der Nachweis des Servers, nicht unsere eigene Rechnung.
 */
export interface ConsentTextBlock {
  version: number
  wortlaut: string
  detailtext: string | null
  hash: string
}

export type ConsentKanal = 'email' | 'sms' | 'whatsapp'

export interface ConsentConfig {
  modell: 'v2' | 'v3'
  /**
   * false, sobald ein Pflichttext für diesen Mandanten nicht freigegeben ist
   * (fail-closed, Spec S4/S5). Das Tablet zeigt dann eine Wartemeldung statt
   * eines improvisierten Ersatztextes.
   */
  verfuegbar: boolean
  grund: string | null
  /** Nur die Kanäle, die dieser Betrieb tatsächlich anbietet. */
  kanaele: ConsentKanal[]
  /** WhatsApp ist ein Unterkästchen — nur sichtbar, wenn der Kanal aktiv ist. */
  whatsapp_option: boolean
  versorgung: ConsentTextBlock | null
  kontakt: ConsentTextBlock | null
  datenschutzhinweise: { version: number; wortlaut: string } | null
}

export interface CheckinConfig {
  tenant_name: string
  tenant_slug: string
  filiale_name: string | null
  filiale_id: string | null
  logo_url: string | null
  welcome_text: string
  fields: {
    hobbys: boolean
    beschwerden: boolean
    bildschirmzeit: boolean
    // Marketing-Attribution (2026-07). Optional fuer Rueckwaertskompatibilitaet
    // mit aelteren Backend-Versionen der checkin-config Edge-Function.
    marketing_quelle?: boolean
  }
  /**
   * Tenant-Feature-Flags die das Formular beeinflussen.
   * Wird seit Edge-Function-Update 2026-04-15 ausgeliefert. Optional für
   * Rückwärtskompatibilität mit älteren Backend-Versionen.
   */
  features?: {
    akustik?: boolean
  }
  /**
   * Legacy: Hex-Override aus tenants.settings.checkin.primary_color.
   * Wenn gesetzt, gewinnt das ueber brand_color (Backwards-Compat fuer
   * Bestandskunden die bereits einen eigenen Hex-Wert konfiguriert haben).
   */
  primary_color: string | null
  /**
   * Welle 9 (2026-04-28): Tenant-Markenfarbe als HSL-Triplet aus tenant_theme.
   * Optional fuer Rueckwaertskompatibilitaet mit aelteren Backend-Versionen
   * der checkin-config Edge-Function.
   */
  brand_color?: {
    h: number
    s: number
    l: number
  }
  submit_url: string
  submit_token: string
  token_expires_at: number
  /**
   * T5 (2026-08-30): Einwilligungstexte + Kanalliste des Mandanten.
   * Optional — ältere Backend-Versionen liefern das Feld nicht, dann bleibt
   * das Tablet auf dem v2-Pfad.
   */
  consent?: ConsentConfig
  /**
   * ra-w4 (aurora-v2 Plan 2026-09-27): Adressen der zentralen Rechtsseiten des
   * Betriebs. Optional, aeltere Backend-Versionen liefern das Feld nicht; null,
   * wenn der Server keine gueltigen Adressen bilden kann.
   */
  rechtsseiten?: Rechtsseiten | null
}

export interface Rechtsseiten {
  impressum_url: string
  datenschutz_url: string
  /**
   * Nur false, wenn die Sperre (Stufe S3) an ist UND der Betrieb sein Impressum
   * nicht bestaetigt hat. Entschieden wird auf dem Server, nicht hier.
   */
  impressum_gueltig: boolean
}

// Config-API-URL — Default Testserver, überschreibbar per Env
const CONFIG_API_BASE = import.meta.env.VITE_SUPABASE_URL || 'https://supabase-test.askitech.de'

// Ohne Grenze bliebe ein hängendes Tablet mit den Angaben des Kunden stehen.
const ANTWORT_GRENZE_MS = 30_000
const NOCHMAL_LADEN = { stumm: 'Bitte versuche es noch einmal oder wende dich an das Team.', ohneNetz: 'Bitte prüfe das WLAN und versuche es noch einmal.' }
async function mitGrenze<T>(aufruf: (signal: AbortSignal) => Promise<T>, rat = NOCHMAL_LADEN): Promise<T> {
  const abbruch = new AbortController()
  const uhr = setTimeout(() => abbruch.abort(), ANTWORT_GRENZE_MS)
  try {
    return await aufruf(abbruch.signal)
  } catch (e) {
    if (abbruch.signal.aborted) throw new Error(`Der Server antwortet gerade nicht. ${rat.stumm}`)
    // Ohne Netz wirft fetch einen TypeError mit englischem Browsertext („Load failed“, „Failed to fetch“).
    if (e instanceof TypeError) throw new Error(`Keine Verbindung. ${rat.ohneNetz}`)
    throw e
  } finally {
    clearTimeout(uhr)
  }
}

/** Liest den Inhalt; null, wenn er kein JSON ist (z. B. die Fehlerseite eines Zwischenservers). Netzfehler gehen weiter. */
async function inhaltLesen(res: Response): Promise<Record<string, unknown> | null> {
  try {
    return await res.json()
  } catch (e) {
    if (e instanceof SyntaxError) return null
    throw e
  }
}
const fehlertext = (inhalt: Record<string, unknown> | null, sonst: string) =>
  typeof inhalt?.error === 'string' && inhalt.error ? inhalt.error : sonst

export async function fetchCheckinConfig(tenantSlug: string, filialeSlug?: string): Promise<CheckinConfig> {
  const params = new URLSearchParams({ tenant: tenantSlug })
  if (filialeSlug) params.set('filiale', filialeSlug)

  return mitGrenze(async (signal) => {
    const res = await fetch(`${CONFIG_API_BASE}/functions/v1/checkin-config?${params}`, { signal })
    const inhalt = await inhaltLesen(res)
    if (!res.ok || !inhalt) throw new Error(fehlertext(inhalt, 'Der Check-in konnte gerade nicht geladen werden. Bitte versuche es noch einmal.'))
    return inhalt as unknown as CheckinConfig
  })
}

/**
 * Fehler eines Submit-Aufrufs samt Maschinen-Code des Servers.
 *
 * WARUM EIN EIGENER FEHLERTYP: `checkin-submit` antwortet bei einem
 * ueberholten Einwilligungstext mit HTTP 409 und `code: 'consent_text_veraltet'`.
 * Vorher warf diese Datei nur `err.error` — der Code ging verloren, und der
 * Client haette den Fall am deutschen Fehlertext erraten muessen. Ein Text ist
 * keine Schnittstelle: er darf sich aendern, ohne dass etwas bricht. Der Code
 * darf das nicht.
 */
export class CheckinSubmitError extends Error {
  readonly status: number
  readonly code: string | null

  constructor(message: string, status: number, code: string | null) {
    super(message)
    this.name = 'CheckinSubmitError'
    this.status = status
    this.code = code
  }
}

// Geänderte Angaben bekämen eine neue Kennung und damit womöglich einen zweiten Check-in, deshalb „unverändert“.
const UNVERAENDERT = 'sende ihn unverändert noch einmal ab, dann kommt er nicht doppelt an.'
const VIELLEICHT_DA = 'Dein Check-in kann trotzdem angekommen sein.'
const ANTWORT_UNKLAR = `Der Server hat nicht richtig geantwortet. ${VIELLEICHT_DA} Bitte ${UNVERAENDERT}`
const NOCHMAL_SENDEN = { stumm: `${VIELLEICHT_DA} Bitte ${UNVERAENDERT}`, ohneNetz: `${VIELLEICHT_DA} Bitte prüfe das WLAN und ${UNVERAENDERT}` }

// Bricht die Verbindung ab oder antwortet der Server mit einem Fehler (5xx) oder unlesbar, kann der Check-in trotzdem
// angekommen sein. Jeder weitere Versuch mit denselben Angaben trägt deshalb dieselbe Kennung, bis einer bestätigt ist.
// Auch eine Ablehnung verwirft sie nicht: 401 und 429 können kommen, bevor der Server nach der Kennung sieht, und sagen
// nichts über einen früheren Versuch. Geänderte Angaben oder Einwilligungstexte bekommen ohnehin eine neue.
// Nach 15 Minuten gilt der Versuch als vergessen: Wer später mit gleichen Angaben wiederkommt, ist ein neuer Besuch.
const VERSUCH_GILT_MS = 15 * 60 * 1000
let offenerVersuch: { inhalt: string; id: string; um: number } | null = null

export async function submitCheckin(
  submitUrl: string,
  submitToken: string,
  data: Record<string, unknown>
): Promise<{ ok: true }> {
  // Seit sec-w3 (Aurora, 29.09.2026) antwortet checkin-submit fuer Neu- und Bestandskunden
  // identisch mit { ok: true } - ohne Kennungen, damit die oeffentliche Seite nicht verraet,
  // ob jemand Kunde des Betriebs ist. Die App wertete die Felder nie aus.
  // safeRandomUUID statt crypto.randomUUID(): letzteres crasht auf iOS Safari <15.4
  // bzw. im Non-Secure-Context (HTTP-Messe-Tablet). request_id dient nur der
  // Idempotenz — kein Sicherheitswert, Fallbacks daher unbedenklich.
  const inhalt = JSON.stringify(data)
  const bekannt = offenerVersuch?.inhalt === inhalt && Date.now() - offenerVersuch.um < VERSUCH_GILT_MS
  const requestId = bekannt ? offenerVersuch!.id : safeRandomUUID()
  offenerVersuch = { inhalt, id: requestId, um: Date.now() }

  const { res, inhalt: antwort } = await mitGrenze(async (signal) => {
    const res = await fetch(submitUrl, {
      signal,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Checkin-Token': submitToken,
      },
      body: JSON.stringify({ ...data, request_id: requestId }),
    })
    return { res, inhalt: await inhaltLesen(res) }
  }, NOCHMAL_SENDEN)

  const angekommen = res.ok && antwort?.ok === true
  const abgelehnt = res.status >= 400 && res.status < 500
  if (angekommen) offenerVersuch = null
  if (!angekommen) {
    throw new CheckinSubmitError(
      fehlertext(antwort, abgelehnt ? 'Der Check-in wurde nicht angenommen. Bitte versuche es noch einmal oder wende dich an das Team.' : ANTWORT_UNKLAR),
      res.status,
      typeof antwort?.code === 'string' ? antwort.code : null,
    )
  }

  return { ok: true }
}

// Legacy-Modus prüfen: Wenn VITE_STANDORT gesetzt ist, läuft die App im AKZ-Legacy-Modus
export function isLegacyMode(): boolean {
  return !!import.meta.env.VITE_STANDORT && !!import.meta.env.VITE_N8N_WEBHOOK_URL
}
