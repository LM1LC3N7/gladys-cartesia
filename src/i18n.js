// -----------------------------------------------------------------------------
// Every text shown to the user, in English and French. `{name}` placeholders
// are filled by `t`. No text carries a key, a secret or the spoken text.
// -----------------------------------------------------------------------------

export const ALL_TEXTS = {
  // Status (Configuration screen).
  not_configured: {
    en: 'Enter the API key of your Cartesia account.',
    fr: 'Saisissez la clé d’API de votre compte Cartesia.',
  },
  key_invalid: {
    en: 'The API key is not valid (16 to 256 letters, digits, “-” or “_”, no space).',
    fr: 'La clé d’API n’est pas valide (16 à 256 lettres, chiffres, « - » ou « _ », sans espace).',
  },
  key_admin: {
    en: 'This is an admin API key: Cartesia refuses it for speech. Create a standard API key on play.cartesia.ai/keys.',
    fr: 'C’est une clé d’API d’administration : Cartesia la refuse pour la parole. Créez une clé d’API standard sur play.cartesia.ai/keys.',
  },
  model_invalid: { en: 'Unknown Cartesia model.', fr: 'Modèle Cartesia inconnu.' },
  voice_invalid: {
    en: 'A voice is not valid: paste the identifier of a Cartesia voice (a UUID such as 0a1b2c3d-…), or the address of its page (play.cartesia.ai/voices/…).',
    fr: 'Une voix n’est pas valide : collez l’identifiant d’une voix Cartesia (un UUID comme 0a1b2c3d-…), ou l’adresse de sa page (play.cartesia.ai/voices/…).',
  },
  voice_missing: {
    en: 'Enter the voice of the default language: Cartesia needs a voice in every request.',
    fr: 'Saisissez la voix de la langue par défaut : Cartesia exige une voix dans chaque requête.',
  },
  language_invalid: { en: 'Unknown default language.', fr: 'Langue par défaut inconnue.' },
  speed_invalid: { en: 'Unknown speaking speed.', fr: 'Vitesse de parole inconnue.' },
  limit_invalid: {
    en: 'The daily limit must be a whole number between 500 and 10,000,000 credits.',
    fr: 'La limite quotidienne doit être un nombre entier de 500 à 10 000 000 crédits.',
  },
  max_text_invalid: {
    en: 'The maximum length of a text must be a whole number between 100 and 2,000 characters.',
    fr: 'La longueur maximale d’un texte doit être un nombre entier de 100 à 2 000 caractères.',
  },
  config_unread: {
    en: 'The configuration could not be read from Gladys yet; trying again.',
    fr: 'La configuration n’a pas encore pu être lue depuis Gladys ; nouvel essai en cours.',
  },
  ready: {
    en: 'Ready. The key is checked by Cartesia at the first announcement or with the Test button.',
    fr: 'Prêt. La clé est vérifiée par Cartesia à la première annonce ou avec le bouton Tester.',
  },
  not_persisted: {
    en: 'Ready, but the counter of credits is not saved (/data unread, read-only or slow): only {sends} announcements are sent in 24 hours until it is.',
    fr: 'Prêt, mais le compteur de crédits n’est pas enregistré (/data non lu, en lecture seule ou lent) : seules {sends} annonces partent en 24 heures tant qu’il ne l’est pas.',
  },
  limit_fallback: {
    en: 'The reserve budget of {sends} announcements in 24 hours is used while /data is unread or cannot be written: nothing more is sent until it works again.',
    fr: 'Le budget de secours de {sends} annonces en 24 heures est épuisé alors que /data est illisible ou non inscriptible : plus rien n’est envoyé tant qu’il ne refonctionne pas.',
  },
  working: {
    en: 'Cartesia answered (model {model}); {used} credits counted over the last 24 hours.',
    fr: 'Cartesia a répondu (modèle {model}) ; {used} crédits comptés sur les dernières 24 heures.',
  },
  refused: {
    en: 'Cartesia refused this API key (HTTP 401: wrong, deleted or regenerated key). Nothing is sent with it until the key changes or the Test button succeeds.',
    fr: 'Cartesia a refusé cette clé d’API (HTTP 401 : clé erronée, supprimée ou régénérée). Plus rien n’est envoyé avec elle tant que la clé ne change pas ou que le bouton Tester ne réussit pas.',
  },
  denied: {
    en: 'Cartesia denied the synthesis (HTTP 403). The key itself is not taken as refused.',
    fr: 'Cartesia a refusé la synthèse (HTTP 403). La clé elle-même n’est pas tenue pour refusée.',
  },
  no_credit: {
    en: 'Cartesia says the account has no credit left (quota exceeded): enable overages or change plan on play.cartesia.ai. No request before {time} (UTC).',
    fr: 'Cartesia indique que le compte n’a plus de crédit (quota dépassé) : activez les dépassements ou changez d’offre sur play.cartesia.ai. Aucune requête avant {time} (UTC).',
  },
  paused: {
    en: 'Cartesia asked to slow down or failed: no request before {time} (UTC).',
    fr: 'Cartesia a demandé de ralentir ou a échoué : aucune requête avant {time} (UTC).',
  },
  invalid: {
    en: 'Cartesia refused the request ({detail}): check the voices, the model and the languages.',
    fr: 'Cartesia a refusé la requête ({detail}) : vérifiez les voix, le modèle et les langues.',
  },
  timeout: {
    en: 'Cartesia did not answer in time.',
    fr: 'Cartesia n’a pas répondu à temps.',
  },
  network: {
    en: 'Cartesia could not be reached, or the connection was cut (network).',
    fr: 'Cartesia est injoignable, ou la connexion a été coupée (réseau).',
  },
  bad_answer: {
    en: 'Cartesia sent an answer that is not an MP3 clip.',
    fr: 'Cartesia a envoyé une réponse qui n’est pas un clip MP3.',
  },
  too_large: {
    en: 'The clip is larger than the 5 MB Gladys accepts.',
    fr: 'Le clip dépasse les 5 Mo acceptés par Gladys.',
  },
  limit_reached: {
    en: 'The daily limit of {limit} credits is reached ({used} counted over the last 24 hours): nothing more is sent until older ones are 24 hours old, or with a higher limit.',
    fr: 'La limite quotidienne de {limit} crédits est atteinte ({used} comptés sur les dernières 24 heures) : plus rien n’est envoyé avant que les plus anciens aient 24 heures, ou avec une limite plus haute.',
  },
  busy: {
    en: 'Too many announcements at once: this one was not sent.',
    fr: 'Trop d’annonces à la fois : celle-ci n’a pas été envoyée.',
  },
  empty_text: {
    en: 'Nothing to say: the text is empty.',
    fr: 'Rien à dire : le texte est vide.',
  },
  stopped: {
    en: 'The integration is stopping.',
    fr: 'L’intégration s’arrête.',
  },
  // The Test button.
  test_ok: {
    en: 'Cartesia answered: model {model}, voice {voice}, {size} KB of MP3 in {ms} ms. Nothing is played here: try a “Play a notification” scene action.',
    fr: 'Cartesia a répondu : modèle {model}, voix {voice}, {size} Ko de MP3 en {ms} ms. Rien n’est joué ici : essayez l’action de scène « Jouer une notification ».',
  },
  test_sentence_en: {
    en: 'Hello, this is Cartesia speaking for Gladys.',
    fr: 'Hello, this is Cartesia speaking for Gladys.',
  },
  test_sentence_fr: {
    en: 'Bonjour, ici Cartesia qui parle pour Gladys.',
    fr: 'Bonjour, ici Cartesia qui parle pour Gladys.',
  },
  test_sentence_de: {
    en: 'Hallo, hier spricht Cartesia für Gladys.',
    fr: 'Hallo, hier spricht Cartesia für Gladys.',
  },
};

/** The text of `key` in `lang` ('fr' or English), placeholders filled. */
export function t(key, lang = 'en', vars = {}) {
  const entry = ALL_TEXTS[key] ?? ALL_TEXTS.network;
  const text = lang === 'fr' ? entry.fr : entry.en;
  return text.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m));
}

/** Both languages, for setConnectionStatus and the action results. */
export function both(key, vars = {}) {
  return { en: t(key, 'en', vars), fr: t(key, 'fr', vars) };
}
