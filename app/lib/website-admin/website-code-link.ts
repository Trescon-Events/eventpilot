/* THE address of the small Worker that manages access in GitHub, and THE switch for giving and taking access: both only here.
   Without an address or a key the card says that the connection is missing. Until giving access is released, GIVE stays false and the card only shows who has access.
   The two variables are for tests on a computer; they are not set on Railway. The key is pasted under Keys & Credentials (managed-keys.ts). */
const ADDRESS = 'https://website-code-access.trescon.workers.dev/', GIVE = false
export const codeLink = () => ({ url: process.env.WEBSITE_CODE_URL || ADDRESS, give: process.env.WEBSITE_CODE_GIVE ? process.env.WEBSITE_CODE_GIVE === 'on' : GIVE, key: process.env.WEBSITE_CODE_KEY || '' })
