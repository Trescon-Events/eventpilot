import KeysShell from '@/app/components/keys/KeysShell'

/* Access is unchanged: middleware lets only platform admins open /admin/settings, and the dates and the Renew steps are Super Admin only on the server (requireSuperAdmin in the APIs). */
export default function KeysLayout({ children }: { children: React.ReactNode }) { return <KeysShell>{children}</KeysShell> }
