import { createFileRoute } from '@tanstack/react-router'
import { VipPage } from '@/features/rustylub'
export const Route = createFileRoute('/_authenticated/vip')({ component: VipPage })
