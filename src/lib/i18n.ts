import { ID } from "./i18n-id";

export type Language = "en" | "id";

/** English is the text itself, so a sentence missing from the Indonesian list does not compile. */
export type Message = keyof typeof ID;

declare const untranslated: unique symbol;

/**
 * Text written outside a component, where the language is not known yet. It cannot be put on the
 * page as it is: only t() and translate() accept it, so none can be shown in the wrong language.
 */
export interface Msg {
  readonly [untranslated]: true;
}

export function msg(text: Message): Msg {
  return text as unknown as Msg;
}

export type Values = Record<string, string | number | null | undefined | false>;
export type Translate = (text: Message | Msg, values?: Values) => string;

function fill(text: string, values?: Values): string {
  if (!values) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (!(name in values)) return whole;
    const value = values[name];
    return value === null || value === undefined || value === false ? "" : String(value);
  });
}

const translators: Record<Language, Translate> = {
  en: (text, values) => fill(text as string, values),
  id: (text, values) => fill((ID as Record<string, string>)[text as string] ?? (text as string), values),
};

export function translatorFor(language: Language): Translate {
  return translators[language];
}

// ---------------------------------------------------------------- the chosen language

/** Also read by the script in layout.tsx and by the desktop app, for its own question on closing. */
export const LANGUAGE_COOKIE = "lft-language";

let current: Language = "en";
const listeners = new Set<() => void>();

export function getLanguage(): Language {
  return current;
}

export function onLanguageChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function setLanguage(language: Language): void {
  if (language === current) return;
  current = language;
  for (const listener of listeners) listener();
}

/** For code outside components. Text already on the page only follows a switch through useT(). */
export const translate: Translate = (text, values) => translators[current](text, values);

/** A message from the local server, which always answers in English. */
export function translateServerText(text: string, values?: Values): string {
  return translate(text as Message, values);
}
