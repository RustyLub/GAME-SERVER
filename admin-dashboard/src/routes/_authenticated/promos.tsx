import { createFileRoute } from '@tanstack/react-router'
import { PromosPage } from '@/features/rustylub'
export const Route = createFileRoute('/_authenticated/promos')({ component: PromosPage })
