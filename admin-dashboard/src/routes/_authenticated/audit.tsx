import { createFileRoute } from '@tanstack/react-router'
import { AuditPage } from '@/features/rustylub'
export const Route = createFileRoute('/_authenticated/audit')({ component: AuditPage })
