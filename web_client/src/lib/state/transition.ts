/**
 * Richtung des nächsten Seitenübergangs. Links wie „Vorheriger“/„Nächster“ setzen sie vor der Navigation;
 * das Layout liest sie in onNavigate und löscht sie danach wieder.
 * null = Standard (Überblendung; zwischen zwei Review-Seiten: „weiter“).
 */
export const vt: { direction: 'next' | 'prev' | null } = { direction: null };
