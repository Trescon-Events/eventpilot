import { NextRequest, NextResponse } from 'next/server'
import { guarded } from '@/app/lib/smart-data/guarded'
import { eventChoices } from '@/app/lib/smart-data/targets'

/* The events a person can look someone up for, with the targets their team may use. */
export const GET = (req: NextRequest) => guarded(req, 'lookup', async who => NextResponse.json({ events: await eventChoices(who) }))
