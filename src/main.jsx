import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConvexReactClient } from "convex/react";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import "./index.css";
import App from "./App.jsx";
import { convexApi, getConvexUrl } from "./convexApi";

const convexUrl = getConvexUrl();
const convexClient = convexUrl ? new ConvexReactClient(convexUrl) : null;

createRoot(document.getElementById("root")).render(
  <StrictMode>
    {convexClient ? (
      <ConvexAuthProvider
        client={convexClient}
        api={{
          refreshSession: convexApi.auth.refreshSession,
          signOut: convexApi.auth.signOut,
          isAuthenticated: convexApi.auth.isAuthenticated,
        }}
      >
        <App backendConfigured={true} />
      </ConvexAuthProvider>
    ) : (
      <App backendConfigured={false} />
    )}
  </StrictMode>
);
