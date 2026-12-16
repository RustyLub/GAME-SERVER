import { createFileRoute } from '@tanstack/react-router'
import { ContentPage } from '@/features/rustylub'
export const Route = createFileRoute('/_authenticated/content')({ component: ContentPage })
