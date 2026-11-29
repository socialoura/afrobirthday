import Link from "next/link";
import { fusionGuides } from "@/lib/fusionGuides";
import { fusionGuideSlugs, type FusionGuideSlug } from "@/lib/fusionGuideRoutes";

export default function FusionGuideDirectory({ guides = fusionGuideSlugs, heading = "Guides et tarifs" }: {
  guides?: readonly FusionGuideSlug[];
  heading?: string;
}) {
  return (
    <section className="fusion-guide-directory" id="fusion-guides">
      <div className="section-container">
        <h2>{heading}</h2>
        <ul role="list">
          {guides.map((slug) => (
            <li key={slug}><Link href={`/fr/${slug}`}>{fusionGuides[slug].label}</Link></li>
          ))}
        </ul>
      </div>
    </section>
  );
}
