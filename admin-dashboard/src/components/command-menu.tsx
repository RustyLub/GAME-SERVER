import React from 'react'
import { useNavigate } from '@tanstack/react-router'
import { ArrowRight, ChevronRight } from 'lucide-react'
import { useSearch } from '@/context/search-provider'
import {
  CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/ui/command'
import { sidebarData } from './layout/data/sidebar-data'
import { ScrollArea } from './ui/scroll-area'

const ownerOnly = ['/vip', '/orders', '/audit', '/wipes']
export function CommandMenu({ role }: { role: 'owner' | 'admin' }) {
  const navigate = useNavigate()
  const { open, setOpen } = useSearch()
  const groups = sidebarData.navGroups.map(group => ({
    ...group,
    items: group.items.filter(item => {
      if (!item.url) return true
      return role === 'owner' || !ownerOnly.includes(item.url)
    }),
  }))

  const runCommand = React.useCallback((command: () => unknown) => {
    setOpen(false)
    command()
  }, [setOpen])

  return (
    <CommandDialog modal open={open} onOpenChange={setOpen}>
      <CommandInput placeholder='Введите команду или название раздела…' />
      <CommandList>
        <ScrollArea type='hover' className='h-72 pe-1'>
          <CommandEmpty>Ничего не найдено.</CommandEmpty>
          {groups.map(group => (
            <CommandGroup key={group.title} heading={group.title}>
              {group.items.map((navItem, i) => {
                if (navItem.url) return (
                  <CommandItem key={`${navItem.url}-${i}`} value={navItem.title} onSelect={() => runCommand(() => navigate({ to: navItem.url }))}>
                    <div className='flex size-4 items-center justify-center'><ArrowRight className='size-2 text-muted-foreground/80' /></div>
                    {navItem.title}
                  </CommandItem>
                )
                return navItem.items?.map((subItem, i) => (
                  <CommandItem key={`${navItem.title}-${subItem.url}-${i}`} value={`${navItem.title}-${subItem.url}`} onSelect={() => runCommand(() => navigate({ to: subItem.url }))}>
                    <div className='flex size-4 items-center justify-center'><ArrowRight className='size-2 text-muted-foreground/80' /></div>
                    {navItem.title} <ChevronRight /> {subItem.title}
                  </CommandItem>
                ))
              })}
            </CommandGroup>
          ))}
        </ScrollArea>
      </CommandList>
    </CommandDialog>
  )
}
