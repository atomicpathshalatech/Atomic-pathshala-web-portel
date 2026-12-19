import Link from "next/link";
import {
  Sparkles,
  Image as ImageIcon,
  Wand2,
  UserSquare2,
  Clapperboard,
  Film,
  Palette,
  ArrowRight,
} from "lucide-react";

export const metadata = { title: "Creative Studio · Content Studio" };

const CARDS: Array<{
  title: string;
  desc: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  tag?: string;
}> = [
  {
    title: "Thumbnail Studio",
    desc: "5 concepts + AI background, layered composer with logo, teacher cutout, chemistry & text layers. Export PNG in YouTube sizes.",
    href: "/team/content-studio/authenticity?tab=thumbnail",
    icon: ImageIcon,
  },
  {
    title: "Image Refinement Studio",
    desc: "Analyze then refine any image — composition, lighting, colour, contrast, replace/remove background, variations. Original is kept as its own version.",
    href: "/team/content-studio/authenticity?tab=image",
    icon: Wand2,
  },
  {
    title: "Presenter Clip",
    desc: "Add natural motion to an authorized faculty photo (image-to-video). Not lip-synced and not a true talking-head — honest by design.",
    href: "/team/content-studio/creative/presenter",
    icon: UserSquare2,
    tag: "image-to-video",
  },
  {
    title: "Animation Studio",
    desc: "Storyboard-based chemistry, molecular, diagram, concept, intro & logo animations. Molecules depicted exactly; stills + optional motion clips.",
    href: "/team/content-studio/creative/animation",
    icon: Clapperboard,
  },
  {
    title: "Reference → Brief",
    desc: "Study a reference video's technique and get an ORIGINAL Atomic Pathshala production brief. Never copies script, visuals, music or identity.",
    href: "/team/content-studio/creative/reference",
    icon: Film,
  },
  {
    title: "Brand Assets",
    desc: "Logo, brand colours, subject palette, typography, tone and CTA — used automatically across the studio.",
    href: "/team/content-studio/authenticity?tab=brand",
    icon: Palette,
  },
];

export default function CreativeStudioHome() {
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <div className="mb-6 flex items-start gap-3">
        <div className="rounded-xl bg-primary/10 p-2.5 text-primary">
          <Sparkles className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-xl font-semibold text-on-surface">Creative Studio</h1>
          <p className="mt-1 text-sm text-on-surface-variant">
            One home for Atomic Pathshala&apos;s visual production — thumbnails, image refinement,
            presenter clips, animations and reference briefs. Brand-consistent, with honest provider
            limits (no fake renders, no 4K promises, no guaranteed outcomes).
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {CARDS.map((c) => {
          const Icon = c.icon;
          return (
            <Link
              key={c.title}
              href={c.href}
              className="group rounded-xl border border-outline-variant bg-surface p-4 transition hover:border-primary hover:shadow-sm"
            >
              <div className="flex items-center gap-2.5">
                <span className="rounded-lg bg-surface-container p-2 text-primary">
                  <Icon className="h-5 w-5" />
                </span>
                <h2 className="text-sm font-semibold text-on-surface">{c.title}</h2>
                {c.tag && (
                  <span className="ml-auto rounded-full bg-tertiary/15 px-2 py-0.5 text-[10px] font-medium text-tertiary">
                    {c.tag}
                  </span>
                )}
              </div>
              <p className="mt-2 text-xs leading-relaxed text-on-surface-variant">{c.desc}</p>
              <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-primary">
                Open <ArrowRight className="h-3 w-3 transition group-hover:translate-x-0.5" />
              </span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}
