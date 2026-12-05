import { Tabs } from "@/components/ui/tabs";

export function SettingsTabs({ current }: { current: "security" | "localization" | "states" | "branding" | "backup" | "identity" }) {
  return (
    <div className="mb-6">
      <Tabs current={current} items={[
        { label: "Settings & security", href: "/admin/settings", value: "security" },
        { label: "Localization", href: "/admin/settings/localization", value: "localization" },
        { label: "IDs & school email", href: "/admin/settings/identity", value: "identity" },
        { label: "School branding", href: "/admin/settings/branding", value: "branding" },
        { label: "Backup & restore", href: "/admin/settings/backup", value: "backup" },
        { label: "System states", href: "/admin/settings/states", value: "states" },
      ]} />
    </div>
  );
}
