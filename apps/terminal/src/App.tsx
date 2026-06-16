import "./styles/pos.css";
import { AppProvider, useApp } from "./state/AppContext";
import {
  LoginPage,
  ModeSelectPage,
  ZonesPage,
  TablesPage,
  TablePage,
  MenuPage,
  FollowUpPage,
  KotPreviewPage,
  TakeawayMapPage,
  BackofficePage
} from "./pages";

function ScreenRenderer() {
  const { state } = useApp();

  switch (state.screen) {
    case "login": return <LoginPage />;
    case "mode_select": return <ModeSelectPage />;
    case "zones": return <ZonesPage />;
    case "tables": return <TablesPage />;
    case "table": return <TablePage />;
    case "menu": return <MenuPage />;
    case "followup": return <FollowUpPage />;
    case "kot_preview": return <KotPreviewPage />;
    case "takeaway": return <TakeawayMapPage />;
    case "backoffice": return <BackofficePage />;
    default: return <LoginPage />;
  }
}

export default function App() {
  return (
    <AppProvider>
      <ScreenRenderer />
    </AppProvider>
  );
}
