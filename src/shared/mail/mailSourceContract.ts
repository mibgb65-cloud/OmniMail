export const OFFICIAL_MAIL_SOURCE_IDS = [
  'omnimail', 'icloud', 'linuxdo', 'gmail', 'microsoft', 'qq', 'naver', 'yandex', 'custom',
] as const

export type OfficialMailSourceId = typeof OFFICIAL_MAIL_SOURCE_IDS[number]

// 只有把邮件索引存进 D1 的来源才能参与未读统计、浏览器扩展通知与 Telegram 推送；
// custom 邮箱实时读取 IMAP、不落库，因此不在其列。
export const STORED_MAIL_SOURCE_IDS = [
  'omnimail', 'icloud', 'linuxdo', 'gmail', 'microsoft', 'qq', 'naver', 'yandex',
] as const satisfies readonly OfficialMailSourceId[]

export type StoredMailSourceId = typeof STORED_MAIL_SOURCE_IDS[number]

export const MAIL_SOURCE_WEB_PATHS = {
  omnimail: '/mail/inbox',
  icloud: '/icloud',
  linuxdo: '/linux-do-mail',
  gmail: '/gmail',
  microsoft: '/microsoft',
  qq: '/qq-mail',
  naver: '/naver-mail',
  yandex: '/yandex-mail',
  custom: '/custom-mail',
} as const satisfies Record<OfficialMailSourceId, string>
