/**
 * User-facing text produced on the server: API route errors and lib/* messages.
 * Use with trs() / getLang() from lib/i18n/server-lang.ts.
 */
export const server = {
  notSignedIn: { en: "Not signed in", km: "មិនទាន់បានចូលទេ" },
  wrongEmailOrPassword: { en: "Wrong email or password.", km: "អ៊ីមែល ឬពាក្យសម្ងាត់មិនត្រឹមត្រូវ។" },
  onlyAdmins: { en: "Only admins can do this.", km: "មានតែអ្នកគ្រប់គ្រងទេដែលអាចធ្វើការនេះបាន។" },
  notFound: { en: "Not found", km: "រកមិនឃើញ" },

  // ---- Sign in and first-run setup (app/api/auth/login, app/api/auth/setup) ----
  enterEmailAndPassword: { en: "Enter your email and password.", km: "សូមបញ្ចូលអ៊ីមែល និងពាក្យសម្ងាត់របស់អ្នក។" },
  tooManyAttempts: { en: "Too many attempts. Try again in 15 minutes.", km: "ព្យាយាមច្រើនដងពេក។ សូមសាកម្តងទៀតក្នុងរយៈពេល 15 នាទី។" },
  accountExists: { en: "An account already exists. Sign in instead.", km: "មានគណនីរួចហើយ។ សូមចូលជំនួសវិញ។" },
  setupCodeOnVercel: {
    en: "On Vercel, set SETUP_CODE in the project's environment variables, redeploy, and enter it here.",
    km: "នៅលើ Vercel សូមកំណត់ SETUP_CODE នៅក្នុង environment variables របស់គម្រោង ដាក់ឱ្យដំណើរការឡើងវិញ (redeploy) រួចបញ្ចូលវានៅទីនេះ។",
  },
  setupFromLocalhost: {
    en: "Create the first account from http://localhost on the server, or set SETUP_CODE.",
    km: "សូមបង្កើតគណនីដំបូងពី http://localhost នៅលើម៉ាស៊ីនមេ ឬកំណត់ SETUP_CODE។",
  },
  wrongSetupCode: { en: "Wrong setup code.", km: "លេខកូដរៀបចំមិនត្រឹមត្រូវ។" },
  enterValidEmail: { en: "Enter a valid email.", km: "សូមបញ្ចូលអ៊ីមែលដែលត្រឹមត្រូវ។" },
  firstAccountBeingCreated: {
    en: "The first account is being created right now. Wait a moment, then sign in.",
    km: "គណនីដំបូងកំពុងត្រូវបានបង្កើត។ សូមរង់ចាំបន្តិច រួចចូល។",
  },
  thatAccountExists: { en: "That account already exists. Sign in instead.", km: "គណនីនេះមានរួចហើយ។ សូមចូលជំនួសវិញ។" },

  // ---- Billing (lib/billing.ts, app/api/billing/**) ----
  billingNotSetUp: { en: "Payments aren't set up yet. Ask an admin.", km: "ការបង់ប្រាក់មិនទាន់បានរៀបចំនៅឡើយទេ។ សូមសួរអ្នកគ្រប់គ្រង។" },
  billingPlanEnded: { en: "Your plan has ended. Choose a plan to open your chats again.", km: "ផែនការរបស់អ្នកបានផុតកំណត់ហើយ។ សូមជ្រើសរើសផែនការ ដើម្បីបើកការសន្ទនាឡើងវិញ។" },
  billingAdminNoPlan: { en: "Admins have full access and don't need a plan.", km: "អ្នកគ្រប់គ្រងអាចប្រើបានពេញលេញ ហើយមិនត្រូវការផែនការទេ។" },
  billingPickPlan: { en: "Pick a plan.", km: "សូមជ្រើសរើសផែនការ។" },
  billingAlreadyLifetime: { en: "You already have lifetime access.", km: "អ្នកអាចប្រើបានមួយជីវិតរួចហើយ។" },
  billingQrBeingMade: { en: "Your payment QR is still being made. Try again in a moment.", km: "QR បង់ប្រាក់របស់អ្នកកំពុងត្រូវបានបង្កើត។ សូមសាកម្តងទៀតបន្តិចទៀត។" },
  billingTooManyQrs: {
    en: "You've made several payment QR codes in a few minutes. Wait a little, then try again.",
    km: "អ្នកបានបង្កើត QR បង់ប្រាក់ច្រើនដងក្នុងរយៈពេលប៉ុន្មាននាទី។ សូមរង់ចាំបន្តិច រួចសាកម្តងទៀត។",
  },
  billingBusyRetryIn: { en: "Payments are busy right now. Try again in {s} s.", km: "ប្រព័ន្ធបង់ប្រាក់កំពុងរវល់។ សូមសាកម្តងទៀតក្នុង {s} វិនាទី។" },
  billingCouldntMakeQr: { en: "Couldn't make a payment QR: {error}", km: "មិនអាចបង្កើត QR បង់ប្រាក់បានទេ៖ {error}" },
  billingBusy: { en: "Payments are busy right now.", km: "ប្រព័ន្ធបង់ប្រាក់កំពុងរវល់។" },
  billingCantReachGateway: { en: "Couldn't reach AnajakPay. Try again.", km: "មិនអាចភ្ជាប់ទៅ AnajakPay បានទេ។ សូមសាកម្តងទៀត។" },
  billingGatewayAnswered: { en: "AnajakPay answered {status}.", km: "AnajakPay បានឆ្លើយតប {status}។" },
  billingGatewayRefused: { en: "AnajakPay refused the request.", km: "AnajakPay បានបដិសេធសំណើ។" },
  billingGatewayNoQr: { en: "AnajakPay sent no QR code.", km: "AnajakPay មិនបានផ្ញើកូដ QR មកទេ។" },
  billingUnderpaid: {
    en: "The amount paid was less than the plan's price. Contact an admin.",
    km: "ចំនួនទឹកប្រាក់ដែលបានបង់ តិចជាងតម្លៃផែនការ។ សូមទាក់ទងអ្នកគ្រប់គ្រង។",
  },
  billingCouldntStart: { en: "Couldn't start the payment. Try again.", km: "មិនអាចចាប់ផ្តើមការបង់ប្រាក់បានទេ។ សូមសាកម្តងទៀត។" },
  billingNoSuchPayment: { en: "No such payment.", km: "រកមិនឃើញការបង់ប្រាក់នេះទេ។" },
  billingCouldntCheck: { en: "Couldn't check the payment. It will be checked again.", km: "មិនអាចពិនិត្យការបង់ប្រាក់បានទេ។ វានឹងត្រូវពិនិត្យម្តងទៀត។" },
  // Admin → Users → change a member's plan (lib/billing.ts adminChangeSubscription)
  billingMonthsOrDays: { en: "Give either months or days.", km: "សូមបញ្ចូលចំនួនខែ ឬចំនួនថ្ងៃ (មួយណាមួយ)។" },
  billingMonthsAllowed: { en: "Months must be 1, 3, 6 or 12.", km: "ចំនួនខែត្រូវតែ 1, 3, 6 ឬ 12។" },
  billingDaysRange: { en: "Days must be a whole number from 1 to 366.", km: "ចំនួនថ្ងៃត្រូវតែជាចំនួនគត់ពី 1 ដល់ 366។" },
  billingTheyAlreadyLifetime: { en: "They already have lifetime access. Nothing was changed.", km: "សមាជិកនេះអាចប្រើបានមួយជីវិតរួចហើយ។ មិនបានផ្លាស់ប្តូរអ្វីទេ។" },
  billingUnknownAction: { en: "Unknown action.", km: "សកម្មភាពមិនស្គាល់។" },
} as const;
