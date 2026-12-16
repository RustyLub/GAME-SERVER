import { createFileRoute } from '@tanstack/react-router'
import { OrdersPage } from '@/features/rustylub'
export const Route = createFileRoute('/_authenticated/orders')({ component: OrdersPage })
