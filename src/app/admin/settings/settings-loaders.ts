export type SettingsLoadErrorKey = "identity" | "fulfillment" | "payments" | "channels" | "logo" | "favicon" | "hero" | "how-it-works" | "about-us";
export type SettingsLoadErrors = Partial<Record<SettingsLoadErrorKey, string>>;
export type SettingsLoadErrorSetter = (update: (errors: SettingsLoadErrors) => SettingsLoadErrors) => void;

export async function loadSettingsData<T>(
  key: SettingsLoadErrorKey,
  load: () => Promise<T>,
  setter: (value: T) => void,
  setLoadErrors: SettingsLoadErrorSetter,
) {
  try {
    setter(await load());
    setLoadErrors((errors) => {
      if (!errors[key]) return errors;
      const next = { ...errors };
      delete next[key];
      return next;
    });
  } catch (error) {
    setLoadErrors((errors) => ({ ...errors, [key]: error instanceof Error ? error.message : "Settings unavailable" }));
  }
}