import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { queryClient, router } from "./router";
import { $reducedMotion } from "./stores/motion";

// One switch for CSS animations; JS animation reads the same store.
$reducedMotion.subscribe((reduced) => {
  document.documentElement.dataset.motion = reduced ? "reduced" : "full";
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
