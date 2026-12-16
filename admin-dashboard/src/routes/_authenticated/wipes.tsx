import { createFileRoute } from '@tanstack/react-router'
import { WipesPage } from '@/features/rustylub'
export const Route = createFileRoute('/_authenticated/wipes')({ component: WipesPage })
