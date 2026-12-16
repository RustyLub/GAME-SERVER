import { createFileRoute } from '@tanstack/react-router'
import { PagesPage } from '@/features/pages'

export const Route = createFileRoute('/_authenticated/content')({ component: PagesPage })
