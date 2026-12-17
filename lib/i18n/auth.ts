/** Sign in, first-run setup and the login page (components/LoginForm.tsx, app/login/page.tsx). */
export const auth = {
  // Sign in / create the first account
  signInTitle: { en: "Sign in to Chating", km: "ចូលទៅកាន់ Chating" },
  signInSubtitle: { en: "Your Messenger and Telegram chats in one place.", km: "ការសន្ទនា Messenger និង Telegram របស់អ្នក នៅកន្លែងតែមួយ។" },
  setupTitle: { en: "Create your account", km: "បង្កើតគណនីរបស់អ្នក" },
  setupSubtitle: {
    en: "This is the first run. The account you create here owns this inbox.",
    km: "នេះជាការប្រើលើកដំបូង។ គណនីដែលអ្នកបង្កើតនៅទីនេះ ជាម្ចាស់ប្រអប់សារនេះ។",
  },
  name: { en: "Name", km: "ឈ្មោះ" },
  namePlaceholder: { en: "Your name", km: "ឈ្មោះរបស់អ្នក" },
  email: { en: "Email", km: "អ៊ីមែល" },
  emailPlaceholder: { en: "you@example.com", km: "you@example.com" },
  password: { en: "Password", km: "ពាក្យសម្ងាត់" },
  confirmPassword: { en: "Confirm password", km: "បញ្ជាក់ពាក្យសម្ងាត់" },
  setupCode: { en: "Setup code", km: "លេខកូដរៀបចំ" },
  setupCodeHint: { en: "The SETUP_CODE value from the server's .env.local", km: "តម្លៃ SETUP_CODE ពីឯកសារ .env.local របស់ម៉ាស៊ីនមេ" },
  passwordsDontMatch: { en: "Passwords don't match.", km: "ពាក្យសម្ងាត់មិនដូចគ្នាទេ។" },
  signIn: { en: "Sign in", km: "ចូល" },
  createAccount: { en: "Create account", km: "បង្កើតគណនី" },

  // Login page: the app can't be used yet
  notReadyTitle: { en: "Chating isn't ready yet", km: "Chating មិនទាន់រួចរាល់នៅឡើយទេ" },
  authSecretMissing: {
    en: "AUTH_SECRET is missing or shorter than 32 characters. Set it in .env.local and restart the app.",
    km: "AUTH_SECRET មិនមាន ឬខ្លីជាង 32 តួអក្សរ។ សូមកំណត់វានៅក្នុង .env.local រួចចាប់ផ្តើមកម្មវិធីឡើងវិញ។",
  },
  setupCodeNeededOnVercel: {
    en: "To create the first account on Vercel, set SETUP_CODE (any secret phrase) in the project's environment variables, redeploy, then enter it here.",
    km: "ដើម្បីបង្កើតគណនីដំបូងនៅលើ Vercel សូមកំណត់ SETUP_CODE (ឃ្លាសម្ងាត់ណាមួយ) នៅក្នុង environment variables របស់គម្រោង ដាក់ឱ្យដំណើរការឡើងវិញ (redeploy) រួចបញ្ចូលវានៅទីនេះ។",
  },
  databaseUnreachable: {
    en: "The app can't reach its database right now. Check MONGODB_URI, and that MongoDB Atlas → Network Access allows 0.0.0.0/0. Then reload this page.",
    km: "ឥឡូវនេះ កម្មវិធីមិនអាចភ្ជាប់ទៅមូលដ្ឋានទិន្នន័យបានទេ។ សូមពិនិត្យ MONGODB_URI និងថា MongoDB Atlas → Network Access អនុញ្ញាត 0.0.0.0/0។ បន្ទាប់មកផ្ទុកទំព័រនេះឡើងវិញ។",
  },
  dataUnreadable: {
    en: "The app can't read its data right now. Check the server's log, then reload this page.",
    km: "ឥឡូវនេះ កម្មវិធីមិនអាចអានទិន្នន័យបានទេ។ សូមពិនិត្យ log របស់ម៉ាស៊ីនមេ រួចផ្ទុកទំព័រនេះឡើងវិញ។",
  },
} as const;
