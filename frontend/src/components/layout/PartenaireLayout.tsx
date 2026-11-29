import { Outlet } from "react-router-dom";
import DashboardLayout from "./DashboardLayout";
import { partenaireNav } from "./nav";
import { useAuth } from "../../auth";
import { useFetch } from "../../useFetch";

export default function PartenaireLayout() {
  const { user } = useAuth();
  const { data: profil } = useFetch<{ orangeMoneyOnly: boolean }>("/me/profile");
  const nav = profil?.orangeMoneyOnly
    ? partenaireNav.map((group) => ({
        ...group,
        items: group.items.filter(
          (item) =>
            item.to !== "/partenaire/agents" &&
            item.to !== "/partenaire/qr" &&
            item.to !== "/partenaire/cotations"
        ),
      }))
    : partenaireNav;
  return (
    <DashboardLayout
      nav={nav}
      userName={user?.nom ?? "Partenaire"}
      userMail={user?.email ?? ""}
      homeTo="/partenaire"
    >
      {profil?.orangeMoneyOnly && (
        <div
          style={{
            marginBottom: 16,
            padding: "12px 16px",
            borderRadius: 8,
            background: "var(--sim-primary-50, #e6f1fb)",
            color: "var(--sim-primary, #004b9c)",
            fontSize: 13,
          }}
        >
          Ce compte est réservé aux trois produits Orange Money. Les souscriptions se font uniquement via la clé API dédiée.
        </div>
      )}
      <Outlet />
    </DashboardLayout>
  );
}
