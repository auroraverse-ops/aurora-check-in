import { useState, useEffect, useRef } from "react";
import { useToast } from "@/hooks/use-toast";
import GlassInput from "./GlassInput";
import GeburtsdatumFelder from "./GeburtsdatumFelder";
import SehhilfeCard from "./SehhilfeCard";
import AuroraCheckbox from "./AuroraCheckbox";
import ChipSelector from "./ChipSelector";
import BildschirmzeitSlider from "./BildschirmzeitSlider";
import { z } from "zod";
import type { CheckinConfig } from "@/lib/checkin-config";
import { calculateAge } from "@/lib/age";
import { autofillErlaubt, autofillKennung } from "@/lib/eingabe-geraet";
import ConsentBlockV3 from "./ConsentBlockV3";
import {
  CONSENT_VERALTET_HINWEIS,
  LEERE_AUSWAHL,
  baueConsentPayload,
  darfAbsenden,
  wortlautKennung,
  type ConsentAuswahl,
} from "@/lib/consent-v3";
import { useLeerlauf } from "@/hooks/use-leerlauf";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

// Hobby-Kategorien (seit 2026-04-15: v2 Payload-Schema)
// Motorradfahren neu seit 2026-04, Golfen seit 2026-05.
const HOBBY_SPORT = ["Radfahren", "Motorradfahren", "Golfen", "Wandern", "Joggen", "Anderer Sport"];
const HOBBY_NAHARBEIT = ["Lesen", "Modellbau", "Puzzle"];
const HOBBY_OUTDOOR = ["Gartenarbeit"];
const HOBBY_OPTIONS_ALL = [...HOBBY_SPORT, ...HOBBY_NAHARBEIT, ...HOBBY_OUTDOOR];

const BESCHWERDE_OPTIONS = [
  "Trockene Augen", "Nackenschmerzen", "Lichtempfindlichkeit",
  "Nichts davon",
];

// Anrede — Pflichtfeld auf der Check-in-Seite. UI-Label "Sonstiges",
// DB-Wert "divers" (CHECK-Constraint kunden.anrede aus Mig 011).
const ANREDE_OPTIONS: { value: "herr" | "frau" | "divers"; label: string }[] = [
  { value: "herr",   label: "Herr" },
  { value: "frau",   label: "Frau" },
  { value: "divers", label: "Sonstiges" },
];

// Marketing-Attribution (2026-07): "Wie sind Sie auf uns aufmerksam geworden?".
// Werte deckungsgleich mit Backend (Mig 616 CHECK + checkin-submit Whitelist +
// CHECKIN_MARKETING_QUELLE_WERTE in @aurora-v2/shared).
const MARKETING_QUELLE_OPTIONS: { value: "empfehlung" | "suchmaschine" | "social_media" | "radio" | "zeitung_flyer" | "keine_angabe"; label: string }[] = [
  { value: "empfehlung",    label: "Empfehlung (Freunde, Bekannte, Partner)" },
  { value: "suchmaschine",  label: "Suchmaschine (z. B. Google)" },
  { value: "social_media",  label: "Instagram / Soziale Medien" },
  { value: "radio",         label: "Radio / Audio-Werbung" },
  { value: "zeitung_flyer", label: "Zeitung / Zeitschrift / Flyer" },
  { value: "keine_angabe",  label: "Keine Angabe" },
];

const checkInSchema = z.object({
  anrede: z.enum(["herr", "frau", "divers"], {
    errorMap: () => ({ message: "Bitte waehle eine Anrede aus" }),
  }),
  vorname: z.string().trim().min(1, "Vorname ist erforderlich").max(50),
  nachname: z.string().trim().min(1, "Nachname ist erforderlich").max(50),
  // CHECKIN-PRAXIS-1001 Punkt 4: GeburtsdatumFelder liefert nur ein vollständiges, gültiges Datum, sonst ''.
  geburtsdatum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Bitte das Geburtsdatum vollständig eingeben (TT.MM.JJJJ)"),
  handy: z.string().trim().min(1, "Handynummer ist erforderlich").max(20),
  // F-06 (2026-05-30): email ist nur Pflicht wenn email_nicht_vorhanden = false.
  // Reine Laenge/Format-Pruefung hier, die bedingte Pflicht via superRefine unten.
  email: z.string().trim().max(100),
  email_nicht_vorhanden: z.boolean(),
  sehhilfe: z.array(z.string()).min(1, "Bitte wähle deine Sehhilfe aus"),
  hobbys: z.array(z.string()),
  bildschirmzeit: z.number().min(0).max(16),
  beschwerden: z.array(z.string()),
  gruppen_gespraeche: z.boolean().optional(),
  // Marketing-Attribution (2026-07): "Wie sind Sie auf uns aufmerksam geworden?".
  // Optional — leerer String = keine Auswahl (wird nicht gesendet).
  marketing_quelle: z.enum(['empfehlung', 'suchmaschine', 'social_media', 'radio', 'zeitung_flyer', 'keine_angabe']).or(z.literal('')).optional(),
}).superRefine((data, ctx) => {
  // F-06 (2026-05-30): "Keine E-Mail vorhanden"-Logik. Wenn das Flag NICHT
  // gesetzt ist, muss eine gueltige E-Mail vorliegen. Wenn gesetzt, ist das
  // Feld egal (Backend checkin-submit erwartet email_nicht_vorhanden + leere email).
  if (!data.email_nicht_vorhanden) {
    const emailCheck = z.string().email().safeParse(data.email);
    if (!emailCheck.success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["email"],
        message: "Ungültige E-Mail-Adresse (oder 'Keine E-Mail' ankreuzen)",
      });
    }
  }
});

interface Props {
  config: CheckinConfig;
  onSubmit: (data: Record<string, unknown>) => Promise<unknown>;
}

const AKUSTIK_AB_ALTER = 50;

const LEERES_FORMULAR = {
  anrede: "" as "" | "herr" | "frau" | "divers",
  vorname: "",
  nachname: "",
  geburtsdatum: "",
  handy: "+49 ",
  email: "",
  email_nicht_vorhanden: false,
  sehhilfe: [] as string[],
  hobbys: [] as string[],
  bildschirmzeit: 10,
  beschwerden: [] as string[],
  gruppen_gespraeche: false,
  marketing_quelle: "" as "" | "empfehlung" | "suchmaschine" | "social_media" | "radio" | "zeitung_flyer" | "keine_angabe",
};

const CheckInFormDynamic = ({ config, onSubmit }: Props) => {
  const { toast, dismiss } = useToast();
  // CHECKIN-PRAXIS-1001 Punkt 5: Vorschläge des Browsers nur auf dem eigenen Handy (Link mit ?geraet=handy).
  const [autofill] = useState(() => autofillErlaubt(window.location.search));
  const [isLoading, setIsLoading] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  // Begruessung mit Vornamen (Leutkirch 17.09.): nur der eben selbst eingegebene Vorname,
  // nur fuer die Dauer des Dankesbildschirms; danach wieder leer (oeffentliches Tablet).
  const [begruessungsName, setBegruessungsName] = useState("");

  // Einwilligungs-Architektur T6: das Formular wird nur noch gerendert, wenn der
  // v3-Weg aktiv ist (CheckinPage zeigt sonst die Wartemeldung). Den v2-Rueckfall
  // mit fest eingebautem Wortlaut gibt es seit ph-w0 PH0-02 (26.09.2026) nicht mehr.
  const [consentAuswahl, setConsentAuswahl] = useState<ConsentAuswahl>(LEERE_AUSWAHL);

  useEffect(() => {
    if (!isSuccess) return;
    const timer = setTimeout(() => {
      setIsSuccess(false);
      setBegruessungsName("");
    }, 10000);
    return () => clearTimeout(timer);
  }, [isSuccess]);

  const [formData, setFormData] = useState(LEERES_FORMULAR);

  // CI-11: Alles leeren, auch halbe Geburtsdaten und aufgeklappte Texte (neuer Schlüssel baut das Formular neu auf).
  const [formularNr, setFormularNr] = useState(0);
  const [beruehrt, setBeruehrt] = useState(false);
  const [neuFrage, setNeuFrage] = useState(false);
  const neuBeginnen = () => {
    setFormData(LEERES_FORMULAR);
    setConsentAuswahl(LEERE_AUSWAHL);
    setBeruehrt(false);
    setNeuFrage(false);
    dismiss(); // Die Meldung zum Versuch des vorigen Kunden geht den nächsten nichts an.
    setFormularNr((n) => n + 1);
  };
  // Nicht am eigenen Handy: Dort sieht kein nächster Kunde das Formular.
  const leerlauf = useLeerlauf(beruehrt && !autofill && !isLoading && !isSuccess, neuBeginnen);

  // Das Formular bleibt beim Erneuern der Einstellungen stehen (CI-02). Hat sich dabei der Einwilligungstext geändert,
  // gelten gesetzte Haken nicht mehr: Sie gehörten zu einem anderen Wortlaut. Beim Zeichnen geprüft, nicht danach,
  // damit alte Haken nie zusammen mit dem neuen Text absendbar sind.
  const kennung = wortlautKennung(config.consent);
  const [gezeigteKennung, setGezeigteKennung] = useState(kennung);
  const hakenVerworfen = useRef(false);
  if (kennung !== gezeigteKennung) {
    setGezeigteKennung(kennung);
    if (consentAuswahl.versorgung || consentAuswahl.kanaele.length > 0) {
      hakenVerworfen.current = true;
      setConsentAuswahl(LEERE_AUSWAHL);
    }
  }
  useEffect(() => {
    if (!hakenVerworfen.current) return;
    hakenVerworfen.current = false;
    toast({ title: "Bitte noch einmal bestätigen", description: CONSENT_VERALTET_HINWEIS });
  }, [gezeigteKennung, toast]);

  // Akustik-Frage: nur sichtbar wenn Feature-Flag aktiv UND Kunde >= 50 Jahre
  const alter = calculateAge(formData.geburtsdatum);
  const akustikAktiv = !!config.features?.akustik;
  const zeigeAkustikFrage = akustikAktiv && alter >= AKUSTIK_AB_ALTER;

  const handleInputChange = (field: string, value: string | boolean | string[] | number) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
  };

  const handleSehhilfeToggle = (type: string) => {
    // Seit 2026-04-15: "Keine" ist entfernt — ersetzt durch "Sonnenbrille ohne Stärke".
    // Mehrfachauswahl erlaubt (Brille + Sonnenbrille ist realistisch).
    setFormData((prev) => {
      const isSelected = prev.sehhilfe.includes(type);
      return {
        ...prev,
        sehhilfe: isSelected
          ? prev.sehhilfe.filter((s) => s !== type)
          : [...prev.sehhilfe, type],
      };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    // Haken 1 ist Pflicht (Spec E8/§10.3): der Knopf ist bereits gesperrt,
    // dies ist die zweite Sicherung fuer den Tastatur-/Enter-Weg.
    if (!config.consent || !darfAbsenden(consentAuswahl)) {
      toast({
        title: "Einwilligung erforderlich",
        description: "Bitte bestaetige die Einwilligung zur Versorgung, um fortzufahren.",
        variant: "destructive",
      });
      return;
    }

    const result = checkInSchema.safeParse(formData);

    if (!result.success) {
      const firstError = result.error.errors[0];
      toast({
        title: "Fehler",
        description: firstError.message,
        variant: "destructive",
      });
      return;
    }

    setIsLoading(true);
    dismiss(); // Sonst steht „Bitte sende ihn noch einmal ab“ noch neben dem Willkommen.

    try {
      // v2 Payload — strukturiert, kein Matching mehr nötig
      const sehhilfeObj = {
        brille: formData.sehhilfe.includes("brille"),
        kontaktlinsen: formData.sehhilfe.includes("kontaktlinsen"),
        sonnenbrille_ohne_staerke: formData.sehhilfe.includes("sonnenbrille_ohne_staerke"),
      };

      // Nur senden, was gerade zu sehen ist: Der Betrieb kann ein Feld beim Erneuern abgeschaltet haben.
      const hobbys = config.fields.hobbys ? formData.hobbys : [];
      const beschwerden = config.fields.beschwerden ? formData.beschwerden : [];
      const hobbysObj = {
        sport: hobbys.filter((h) => HOBBY_SPORT.includes(h)),
        naharbeit: hobbys.filter((h) => HOBBY_NAHARBEIT.includes(h)),
        outdoor: hobbys.filter((h) => HOBBY_OUTDOOR.includes(h)),
      };

      const beschwerdenObj = {
        trockene_augen: beschwerden.includes("Trockene Augen"),
        nackenschmerzen: beschwerden.includes("Nackenschmerzen"),
        lichtempfindlichkeit: beschwerden.includes("Lichtempfindlichkeit"),
      };

      const payload: Record<string, unknown> = {
        _schema: 2,
        anrede: result.data.anrede,
        vorname: result.data.vorname,
        nachname: result.data.nachname,
        geburtsdatum: result.data.geburtsdatum,
        handy: result.data.handy,
        // F-06 (2026-05-30): bei "Keine E-Mail vorhanden" leere email + Flag senden.
        // checkin-submit normalisiert email_nicht_vorhanden===true und setzt
        // kunden.email auf NULL (Edge Function index.ts:403-425).
        email: result.data.email_nicht_vorhanden ? "" : result.data.email,
        email_nicht_vorhanden: result.data.email_nicht_vorhanden,
        sehhilfe: sehhilfeObj,
        hobbys: hobbysObj,
        // Ohne die Frage kein Wert: Die Vorgabe von 10 Stunden stünde sonst als Angabe des Kunden in der Akte.
        ...(config.fields.bildschirmzeit ? { bildschirmzeit: result.data.bildschirmzeit } : {}),
        beschwerden: beschwerdenObj,
      };

      // v3 (Spec §11.1): zwei Haken, Wortlaut-Nachweis kommt vom Server.
      const consentTeil = baueConsentPayload(config.consent, consentAuswahl);
      if (!consentTeil.ok) {
        // `finally` setzt isLoading zurueck — hier nur aussteigen.
        toast({ title: "Einwilligung erforderlich", description: consentTeil.fehler, variant: "destructive" });
        return;
      }
      Object.assign(payload, consentTeil.felder ?? {});

      if (zeigeAkustikFrage) {
        payload.akustik = {
          gespraeche_in_gruppen: formData.gruppen_gespraeche,
        };
      }

      // Marketing-Attribution (2026-07): nur senden wenn der Kunde etwas ausgewaehlt
      // hat. Leerer String -> Feld weglassen (Backend speichert dann NULL).
      if (config.fields.marketing_quelle && result.data.marketing_quelle) {
        payload.marketing_quelle = result.data.marketing_quelle;
      }

      await onSubmit(payload);
      setBegruessungsName(result.data.vorname);
      setIsSuccess(true);
      // Der naechste Kunde faengt bei leeren Haken an — nie bei denen des vorigen.
      neuBeginnen();
    } catch (error) {
      console.error("Check-in error:", error);
      toast({
        title: "Fehler",
        description: error instanceof Error ? error.message : "Etwas ist schiefgelaufen. Bitte versuche es erneut.",
        variant: "destructive",
        duration: Infinity, // Bleibt bis zum nächsten Absenden oder „Neu beginnen“: Wer kurz wegsieht, soll sie noch lesen.
      });
    } finally {
      setIsLoading(false);
    }
  };

  if (isSuccess) {
    return (
      <div className="flex flex-col items-center justify-center text-center py-20 space-y-6">
        <div
          className="w-20 h-20 rounded-full flex items-center justify-center mb-4"
          style={{ background: 'hsl(var(--brand-h) var(--brand-s) var(--brand-l) / 0.2)' }}
        >
          <svg
            className="w-10 h-10"
            style={{ color: 'hsl(var(--brand-h) var(--brand-s) var(--brand-l))' }}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2.5}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
          </svg>
        </div>
        <h2 className="text-3xl font-bold text-white leading-snug">
          {begruessungsName
            ? <>Hallo {begruessungsName}, willkommen bei {config.tenant_name}!</>
            : <>Willkommen bei {config.tenant_name},</>}
        </h2>
        <p className="text-xl text-white/80 font-medium">
          Schön dass du da bist!
        </p>
        <p className="text-lg text-white/60">
          Es geht gleich los.
        </p>
      </div>
    );
  }

  return (
    <form
      key={formularNr}
      // Gesendet wird der Stand beim Tippen auf den Knopf: Bis zur Antwort lässt sich nichts mehr umstellen, auch kein Haken.
      {...(isLoading ? { inert: "" } : {})}
      onSubmit={handleSubmit}
      // Nicht als Capture: React zeichnet sonst vor dem Übernehmen neu, und das erste getippte Zeichen geht verloren.
      onClick={() => setBeruehrt(true)}
      onInput={() => setBeruehrt(true)}
      className="space-y-8"
    >
      {/* Anrede — Pflichtfeld, vor dem Namen. UI-Label "Sonstiges" -> DB "divers" */}
      <div className="space-y-4">
        <label className="form-label">
          Anrede <span className="form-label-required">*</span>
        </label>
        <div className="grid grid-cols-3 gap-4">
          {ANREDE_OPTIONS.map((opt) => {
            const active = formData.anrede === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleInputChange("anrede", opt.value)}
                className={`aurora-card flex-1 ${active ? 'active' : ''}`}
              >
                <span
                  className={`text-sm font-medium tracking-wide transition-all duration-300 ${
                    active ? 'text-white' : 'text-white/50'
                  }`}
                >
                  {opt.label}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Name Fields */}
      <div className="grid grid-cols-2 gap-5">
        <GlassInput
          id="vorname" label="Vorname" placeholder="Max"
          autoComplete={autofillKennung(autofill, "given-name")}
          name={autofill ? "given-name" : undefined}
          value={formData.vorname}
          onChange={(e) => handleInputChange("vorname", e.target.value)}
          required
        />
        <GlassInput
          id="nachname" label="Nachname" placeholder="Mustermann"
          autoComplete={autofillKennung(autofill, "family-name")}
          name={autofill ? "family-name" : undefined}
          value={formData.nachname}
          onChange={(e) => handleInputChange("nachname", e.target.value)}
          required
        />
      </div>

      <GeburtsdatumFelder
        value={formData.geburtsdatum}
        onChange={(iso) => handleInputChange("geburtsdatum", iso)}
        autofill={autofill}
        required
      />

      <GlassInput
        id="handy" label="Handy" type="tel" placeholder="+49 170 1234567"
        autoComplete={autofillKennung(autofill, "tel")}
        name={autofill ? "tel" : undefined}
        value={formData.handy}
        onChange={(e) => handleInputChange("handy", e.target.value)}
        required
      />

      {/* F-06 (2026-05-30): E-Mail mit "Keine E-Mail vorhanden"-Option.
          Bei aktivierter Checkbox wird das Feld disabled + leert sich, und
          email_nicht_vorhanden=true geht an checkin-submit (Backend leert email
          + setzt Flag). Erinnerungs-Versand filtert solche Kunden raus. */}
      <div className="space-y-3">
        <GlassInput
          id="email" label="E-Mail" type="email"
          autoComplete={autofillKennung(autofill, "email")}
          name={autofill ? "email" : undefined}
          placeholder={formData.email_nicht_vorhanden ? "— Keine E-Mail vorhanden —" : "max@beispiel.de"}
          value={formData.email}
          onChange={(e) => handleInputChange("email", e.target.value)}
          disabled={formData.email_nicht_vorhanden}
          required={!formData.email_nicht_vorhanden}
        />
        <AuroraCheckbox
          id="email_nicht_vorhanden"
          checked={formData.email_nicht_vorhanden}
          onChange={(checked) => {
            setFormData((prev) => ({
              ...prev,
              email_nicht_vorhanden: checked,
              // Bei Aktivierung E-Mail-Feld leeren (Backend erwartet leere email)
              email: checked ? "" : prev.email,
            }));
          }}
          label="Keine E-Mail-Adresse vorhanden"
        />
      </div>

      {/* Sehhilfe — 2026-04-15: "Keine" entfernt, "Sonnenbrille ohne Stärke" neu */}
      <div className="space-y-4 pt-2">
        <label className="form-label">
          Deine bisherige Sehhilfe <span className="form-label-required">*</span>
        </label>
        <div className="grid grid-cols-3 gap-4">
          <SehhilfeCard
            type="brille" label="Brille"
            active={formData.sehhilfe.includes("brille")}
            onClick={() => handleSehhilfeToggle("brille")}
          />
          <SehhilfeCard
            type="kontaktlinsen" label="Kontaktlinsen"
            active={formData.sehhilfe.includes("kontaktlinsen")}
            onClick={() => handleSehhilfeToggle("kontaktlinsen")}
          />
          <SehhilfeCard
            type="sonnenbrille_ohne_staerke" label="Sonnenbrille ohne Stärke"
            active={formData.sehhilfe.includes("sonnenbrille_ohne_staerke")}
            onClick={() => handleSehhilfeToggle("sonnenbrille_ohne_staerke")}
          />
        </div>
      </div>

      {/* Optionale Felder — per Config gesteuert */}
      {config.fields.hobbys && (
        <ChipSelector
          label="Deine Hobbys" options={HOBBY_OPTIONS_ALL} noneOption="Nichts davon"
          selected={formData.hobbys}
          onChange={(val) => handleInputChange("hobbys", val)}
        />
      )}

      {config.fields.bildschirmzeit && (
        <BildschirmzeitSlider
          label="Durchschnittliche tägliche Bildschirmzeit"
          hint="(Smartphone, PC, Laptop, iPad, TV)"
          value={formData.bildschirmzeit}
          onChange={(val) => handleInputChange("bildschirmzeit", val)}
        />
      )}

      {config.fields.beschwerden && (
        <ChipSelector
          label="Deine Beschwerden" options={BESCHWERDE_OPTIONS} noneOption="Nichts davon"
          selected={formData.beschwerden}
          onChange={(val) => handleInputChange("beschwerden", val)}
        />
      )}

      {/* Akustik-Frage — nur bei aktivem Feature UND Alter >= 50 */}
      {zeigeAkustikFrage && (
        <div className="space-y-3 pt-2">
          <label className="form-label">Dein Hören</label>
          <AuroraCheckbox
            id="gruppen_gespraeche"
            checked={formData.gruppen_gespraeche}
            onChange={(checked) => handleInputChange("gruppen_gespraeche", checked)}
            label="Ich habe manchmal Probleme bei Gesprächen in Gruppen."
          />
        </div>
      )}

      {/* Marketing-Attribution (2026-07): "Wie sind Sie auf uns aufmerksam geworden?".
          Optionales Auswahlfeld am Flow-Ende, nur wenn im Backend aktiviert
          (config.fields.marketing_quelle, standardmaessig an). */}
      {config.fields.marketing_quelle && (
        <div className="space-y-3 pt-2">
          <label className="form-label">Wie sind Sie auf uns aufmerksam geworden?</label>
          <div className="grid gap-2">
            {MARKETING_QUELLE_OPTIONS.map((opt) => {
              const aktiv = formData.marketing_quelle === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleInputChange("marketing_quelle", aktiv ? "" : opt.value)}
                  aria-pressed={aktiv}
                  className={`min-h-12 rounded-xl border px-4 py-3 text-left text-base transition-colors ${
                    aktiv
                      ? "border-aurora-glow bg-aurora-glow/15 text-white"
                      : "border-white/15 bg-white/5 text-white/80 hover:bg-white/10"
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Einwilligungen — T6: die zwei Haken mit den Texten des Mandanten.
          Den v2-Block mit fest eingebautem Wortlaut und Link auf /privacy gibt
          es im Aurora-Weg seit ph-w0 PH0-02 (26.09.2026) nicht mehr. */}
      {config.consent && (
        <ConsentBlockV3
          consent={config.consent}
          auswahl={consentAuswahl}
          onChange={setConsentAuswahl}
        />
      )}

      {/* Submit — bleibt gesperrt, solange Haken 1 fehlt (Spec E8/§10.3). */}
      <div className="pt-6">
        <button
          type="submit"
          disabled={isLoading || !darfAbsenden(consentAuswahl)}
          aria-describedby={darfAbsenden(consentAuswahl) ? undefined : "absenden-hinweis"}
          className="aurora-button"
        >
          {isLoading ? "WIRD VERARBEITET..." : "JETZT EINCHECKEN"}
        </button>
        {!isLoading && config.consent?.verfuegbar && !darfAbsenden(consentAuswahl) && (
          <p id="absenden-hinweis" className="mt-3 text-center text-base text-white/80">
            Bitte bestätige oben zuerst die Einwilligung zur Versorgung.
          </p>
        )}
        {!autofill && (
          <button
            type="button"
            disabled={isLoading}
            onClick={() => setNeuFrage(true)}
            className="mt-4 w-full min-h-12 rounded-xl text-base text-white/70 underline hover:text-white transition-colors"
          >
            Neu beginnen
          </button>
        )}
      </div>

      <AlertDialog open={leerlauf.fragen || neuFrage}>
        <AlertDialogContent className="border-white/15 bg-neutral-900 text-white">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-2xl">{leerlauf.fragen ? "Noch da?" : "Neu beginnen?"}</AlertDialogTitle>
            <AlertDialogDescription className="text-base text-white/80">
              {leerlauf.fragen
                ? "Zum Schutz deiner Daten leeren wir das Formular in wenigen Sekunden."
                : "Deine bisherigen Angaben werden gelöscht."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-3">
            <AlertDialogAction
              className="min-h-12 text-base border border-white/20 bg-white/10 text-white hover:bg-white/20"
              onClick={neuBeginnen}
            >
              {leerlauf.fragen ? "Neu beginnen" : "Angaben löschen"}
            </AlertDialogAction>
            {/* Als „Abbrechen“ angelegt, weil der Dialog diesen Knopf vorwählt: Die Eingabetaste darf nichts löschen. */}
            <AlertDialogCancel
              className="mt-0 min-h-12 text-base border-0 bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
              onClick={() => {
                setNeuFrage(false);
                leerlauf.weiter();
              }}
            >
              Weiter ausfüllen
            </AlertDialogCancel>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
};

export default CheckInFormDynamic;
