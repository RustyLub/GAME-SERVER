import React from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useSearch } from '@/context/search-provider'
import {
  CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList,
} from '@/components/ui/command'
import { canSee, navGroups, type AdminRole } from './layout/nav-config'
import { ScrollArea } from './ui/scroll-area'

export function CommandMenu({ role }: { role: AdminRole }) {
  const navigate = useNavigate()
  const { open, setOpen } = useSearch()
  const groups = navGroups.map(group => ({ ...group, items: group.items.filter(item => canSee(role, item.min)) })).filter(group => group.items.length)

  const runCommand = React.useCallback((command: () => unknown) => {
    setOpen(false)
    command()
  }, [setOpen])

  return (
    <CommandDialog modal open={open} onOpenChange={setOpen}>
      <CommandInput placeholder='Куда перейти? Например: заказы, чаты, страницы…' />
      <CommandList>
        <ScrollArea type='hover' className='h-72 pe-1'>
          <CommandEmpty>Ничего не найдено.</CommandEmpty>
          {groups.map(group => (
            <CommandGroup key={group.title} heading={group.title}>
              {group.items.map(item => (
                <CommandItem key={item.to} value={item.label + ' ' + (item.keywords || '')} onSelect={() => runCommand(() => navigate({ to: item.to }))}>
                  <item.icon className='size-4 text-muted-foreground' />
                  {item.label}
                </CommandItem>
              ))}
            </CommandGroup>
          ))}
        </ScrollArea>
      </CommandList>
    </CommandDialog>
  )
}
