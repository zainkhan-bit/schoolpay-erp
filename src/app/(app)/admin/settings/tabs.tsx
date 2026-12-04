import { Tabs } from "@/components/ui/tabs";

export function SettingsTabs({ current }: { current: "security" | "localization" | "states" }) {
  return (
    <div className="mb-6">
      <Tabs current={current} items={[
        { label: "Settings & security", href: "/admin/settings", value: "security" },
        { label: "Localization", href: "/admin/settings/localization", value: "localization" },
        { label: "System states", href: "/admin/settings/states", value: "states" },
      ]} />
    </div>
  );
}
