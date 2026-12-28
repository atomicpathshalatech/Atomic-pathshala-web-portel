/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  compress: true,
  // Lint runs with `npm run lint`; a lint finding must not stop a production deploy.
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: true },
  images: {
    // Cloud object storage domains (fill in production bucket/CDN host)
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.r2.cloudflarestorage.com",
      },
      {
        // Cloudflare R2 public dev subdomain (pub-xxxx.r2.dev)
        protocol: "https",
        hostname: "**.r2.dev",
      },
      {
        // Atomic Pathshala's custom R2 CDN domain (STORAGE_PUBLIC_URL).
        // Without this, next/image refuses to render uploaded question /
        // profile / module images served from the bucket.
        protocol: "https",
        hostname: "assets.atomicpathshala.in",
      },
      {
        protocol: "https",
        hostname: "**.supabase.co",
      },
      {
        protocol: "https",
        hostname: "**.amazonaws.com",
      },
      {
        protocol: "https",
        hostname: "lh3.googleusercontent.com",
      },
    ],
  },
  experimental: {
    // `@heroicons/react` was listed but isn't a dependency — dropped.
    // Both remaining entries are barrel-heavy packages imported across many
    // client bundles; per-icon / per-function import rewriting keeps route
    // chunks small.
    optimizePackageImports: ["lucide-react", "date-fns"],
    // Back / forward re-fetches pages instead of showing a 30-second-old copy
    // (a class that had ended still showed "Join", new items were missing).
    staleTimes: { dynamic: 0, static: 60 },
    // Headless Chromium and pdf processing libraries:
    // kept out of the bundle and traced into serverless functions properly.
    serverComponentsExternalPackages: ["@sparticuz/chromium", "puppeteer-core", "pdf-lib", "@napi-rs/canvas", "openchemlib"],
    serverActions: {
      bodySizeLimit: "10mb",
    },
    // Trims non-runtime files (docs, source maps, dev-only tooling) out of
    // every serverless function's traced bundle. With ~370 API routes in
    // this app, even a small per-function saving multiplies across every
    // route and every retained deployment (Vercel's "Functions Storage"
    // usage is the sum of every function bundle across every deployment
    // it still has, not just the current one) — this keeps that sum from
    // growing faster than it needs to as the app adds routes over time.
    // Never lists real runtime deps (googleapis/jspdf/livekit-server-sdk/
    // the Prisma query engine) — those are genuinely needed by the routes
    // that import them.
    outputFileTracingExcludes: {
      "*": [
        "**/*.map",
        "**/*.md",
        "**/LICENSE",
        "**/LICENSE.txt",
        "**/CHANGELOG.md",
        "**/*.d.ts.map",
        "node_modules/typescript/**",
        "node_modules/@typescript-eslint/**",
        "node_modules/eslint*/**",
        "node_modules/prettier/**",
        "node_modules/@types/**",
      ],
    },
    // src/lib/whiteboard/branding.ts reads public/brand/logo.png (and a
    // fallback) via fs.readFileSync at request time for the PDF/PPTX export
    // watermark. Next's serverless file tracer does NOT automatically
    // bundle public/ assets into a function's Lambda package (only
    // node_modules/source files it can statically see through imports) -
    // this silently made the watermark logo missing in every production
    // export while working fine in `next dev` (which serves public/
    // straight off disk). Explicitly force-including these two files into
    // every traced function is simpler and more robust than enumerating
    // every route that transitively imports branding.ts (finalization,
    // export-pdf, the cron safety net, pptx export, …).
    outputFileTracingIncludes: {
      "*": ["public/brand/logo.png", "public/atomic-logo.png", "public/brand/signature.*"],
      "/api/tests/[id]/pdf": [
        "node_modules/@sparticuz/chromium/bin/**",
        "public/fonts/**",
        "node_modules/katex/dist/**",
      ],
      "/api/tests/[id]/pdf/route": [
        "node_modules/@sparticuz/chromium/bin/**",
        "public/fonts/**",
        "node_modules/katex/dist/**",
      ],
      // ID cards are printed to PDF by headless Chromium.
      "/api/id-card/pdf": ["node_modules/@sparticuz/chromium/bin/**"],
      "/api/team/id-cards/[userId]/pdf": ["node_modules/@sparticuz/chromium/bin/**"],
      "/api/team/id-cards/send": ["node_modules/@sparticuz/chromium/bin/**"],
      "/api/cron/id-cards/send": ["node_modules/@sparticuz/chromium/bin/**"],
      // Whiteboard PDFs draw their ink with the board engine in headless Chromium.
      "/api/whiteboard/sessions/[id]/export-pdf": ["node_modules/@sparticuz/chromium/bin/**"],
      "/api/whiteboard/sessions/[id]/slides": ["node_modules/@sparticuz/chromium/bin/**"],
      "/api/whiteboard/sessions/[id]/end": ["node_modules/@sparticuz/chromium/bin/**"],
      "/api/whiteboard/sessions/[id]/finalize": ["node_modules/@sparticuz/chromium/bin/**"],
      "/api/cron/whiteboard/finalize-stale-sessions": ["node_modules/@sparticuz/chromium/bin/**"],
      "/api/team/live-class/[scheduleId]/end": ["node_modules/@sparticuz/chromium/bin/**"],
      "/api/batches/[id]/schedule-pdf": ["node_modules/@sparticuz/chromium/bin/**"],
      "/api/team/question-extract/upload": [
        "node_modules/@sparticuz/chromium/bin/**",
        "node_modules/pdfjs-dist/build/pdf.min.mjs",
        "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
      ],
      "/api/team/modules/[id]/process": [
        "node_modules/@sparticuz/chromium/bin/**",
        "node_modules/pdfjs-dist/build/pdf.min.mjs",
        "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
      ],
      "/api/team/modules/[id]/export": ["node_modules/@sparticuz/chromium/bin/**"],
      // AI questions draw their figures (graph / structures / diagram) to PNG with
      // the native canvas and the Liberation Sans font shipped with pdf.js.
      "/api/team/ai-questions/generate": [
        "node_modules/@napi-rs/canvas-linux-x64-gnu/**",
        "node_modules/pdfjs-dist/standard_fonts/LiberationSans-*.ttf",
      ],
      "/api/team/ai-questions/regenerate": [
        "node_modules/@napi-rs/canvas-linux-x64-gnu/**",
        "node_modules/pdfjs-dist/standard_fonts/LiberationSans-*.ttf",
      ],
      // Design Studio: Chrome renders the module, pdf.js reads back the contents' page numbers.
      "/api/team/modules/[id]/design/render": [
        "node_modules/@sparticuz/chromium/bin/**",
        "node_modules/pdfjs-dist/build/pdf.min.mjs",
        "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
      ],
      // Original PDF editor: text boxes with Hindi are laid out by Chrome.
      "/api/team/modules/[id]/save-native": ["node_modules/@sparticuz/chromium/bin/**"],
      // Exercise Builder and PYQ question-module PDFs are printed by Chrome.
      "/api/team/exercises/[id]/export": ["node_modules/@sparticuz/chromium/bin/**"],
      "/api/team/pyq/modules/[id]/export": ["node_modules/@sparticuz/chromium/bin/**"],
      // Board Exam Papers & Most Expected Papers PDFs (Hindi Kokila + Times New Roman + KaTeX + Chromium)
      "/api/board-exam/pyq/[id]/pdf": [
        "node_modules/@sparticuz/chromium/bin/**",
        "public/fonts/**",
        "node_modules/katex/dist/**",
      ],
      "/api/board-exam/pyq/[id]/pdf/route": [
        "node_modules/@sparticuz/chromium/bin/**",
        "public/fonts/**",
        "node_modules/katex/dist/**",
      ],
      "/api/board-exam/expected/pdf": [
        "node_modules/@sparticuz/chromium/bin/**",
        "public/fonts/**",
        "node_modules/katex/dist/**",
      ],
      "/api/board-exam/expected/pdf/route": [
        "node_modules/@sparticuz/chromium/bin/**",
        "public/fonts/**",
        "node_modules/katex/dist/**",
      ],
    },
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=()" },
        ],
      },
      {
        // The service worker must never be held in the HTTP cache, so a
        // deploy's new sw.js is picked up on the next visit. Allow it to
        // control the whole origin.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "public, max-age=0, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/" },
        ],
      },
      {
        source: "/manifest.webmanifest",
        headers: [{ key: "Cache-Control", value: "public, max-age=3600" }],
      },
    ];
  },
  async redirects() {
    return [
      {
        // Registration is now unified into the single mobile-OTP flow on
        // /login (new numbers are detected after OTP and the sign-up form
        // appears inline). The old "Create an account" page is retired; old
        // links and bookmarks land on the unified login. Temporary (307) so a
        // future change isn't fought by aggressively cached permanent redirects.
        source: "/register",
        destination: "/login",
        permanent: false,
      },
    ];
  },
};

export default nextConfig;
