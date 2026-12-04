import { Tabs } from "@/components/ui/tabs";

export function StaffAttendanceTabs({ current }: { current: "register" | "qr" | "geofence" | "corrections" }) {
  return (
    <div className="mb-6">
      <Tabs current={current} items={[
        { label: "Staff register", href: "/hr/attendance", value: "register" },
        { label: "QR sessions", href: "/hr/attendance/qr", value: "qr" },
        { label: "GPS geofence", href: "/hr/attendance/geofence", value: "geofence" },
        { label: "Correction history", href: "/hr/attendance/corrections", value: "corrections" },
      ]} />
    </div>
  );
}
