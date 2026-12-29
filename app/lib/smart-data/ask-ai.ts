import { GoogleGenerativeAI, type ResponseSchema } from '@google/generative-ai'
import { COPY_GENERATION_CONFIG, generateCopy } from '@/app/lib/ai/gemini-call'
import { GEMINI_FLASH_MODEL } from '@/app/lib/ai/models'

export type AskAi = <T>(label: string, instructions: string, material: string, schema: object) => Promise<T>

/** One structured question to Gemini. Throws when it cannot answer, so a failure is never read as "no". */
export const askAi: AskAi = async <T,>(label: string, instructions: string, material: string, schema: object) => {
  if (!process.env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is not set')
  const model = new GoogleGenerativeAI(process.env.GEMINI_API_KEY).getGenerativeModel({ model: GEMINI_FLASH_MODEL, systemInstruction: instructions, generationConfig: { ...COPY_GENERATION_CONFIG, responseSchema: schema as ResponseSchema } })
  return JSON.parse(await generateCopy(model, material, `smart-data ${label}`)) as T
}
