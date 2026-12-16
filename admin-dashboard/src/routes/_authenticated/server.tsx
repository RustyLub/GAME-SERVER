import { createFileRoute } from '@tanstack/react-router'
import { ServerPage } from '@/features/rustylub'
export const Route = createFileRoute('/_authenticated/server')({ component: ServerPage })
