import { preload } from "react-dom";
import Link from "next/link";
import type { Metadata } from "next";
import localFont from "next/font/local";
import { Faq } from "@/components/landing/Faq";
import { Laundry, Line, Photo } from "@/components/landing/Laundry";
import styles from "@/components/landing/laundry.module.css";

// Two families, not one with two files: the second file of one family would replace the first and lose the Hebrew letters.
const headingHebrew = localFont({ variable: "--font-heading-he", src: "../fonts/playpen-sans-hebrew-hebrew-700-normal.woff2", weight: "700", display: "swap" });
const headingLatin = localFont({ variable: "--font-heading-latin", src: "../fonts/playpen-sans-hebrew-latin-700-normal.woff2", weight: "700", display: "swap", preload: false });

const title = "בית בסדר | חלוקת משימות בבית ורשימת קניות משותפת";
const description =
  "בית בסדר היא אפליקציה בעברית לזוגות, למשפחות ולשותפים לדירה. מחלקים את משימות הבית, מתכננים את השבוע ומנהלים רשימת קניות משותפת מהטלפון.";
const url = "https://www.bayitbeseder.com/";
const image = url + "laundry/share.jpg";
export const metadata: Metadata = {
  title: { absolute: title },
  description,
  alternates: { canonical: url },
  openGraph: {
    title,
    description,
    url,
    locale: "he_IL",
    images: [
      { url: image, width: 1200, height: 630, alt: "סל הכביסה של בית בסדר" },
    ],
  },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};
const links = [
  ["/blog", "טיפים לניהול הבית"],
  ["/about", "אודות"],
  ["/privacy", "מדיניות פרטיות"],
  ["/terms", "תנאי שימוש"],
  ["/contact", "צור קשר"],
  [
    "mailto:contact@bayitbeseder.com?subject=משוב%20על%20בית%20בסדר",
    "שלחו משוב במייל",
  ],
  ["https://github.com/eladjak/bayit-beseder", "הקוד ב־GitHub"],
];

export default function LandingPage() {
  // Match the mobile <source>. Next adds a deployment query to the desktop
  // <Image>, so let its high-priority request use that exact URL directly.
  preload("/laundry/home900.webp", {
    as: "image",
    media: "(max-width: 700px)",
    fetchPriority: "high",
  });

  return (
    <div dir="rtl" lang="he" className={`${styles.page} ${headingHebrew.variable} ${headingLatin.variable}`}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "WebApplication",
            name: "בית בסדר",
            url,
            image,
            description,
            inLanguage: "he",
            applicationCategory: "LifestyleApplication",
            offers: {
              "@type": "Offer",
              name: "משימות וקניות",
              price: "0",
              priceCurrency: "ILS",
            },
          }),
        }}
      />
      <Line />
      <header id="hero-section" className={styles.scene}>
        <Photo />
        <div className={styles.paper}>
          <h1>
            מי מקפל
            <br />
            היום?
          </h1>
          <p>מחלקים את משימות הבית ורואים מה נשאר. מי ימצא את הגרב השני?</p>
          <a className={styles.cta} href="#divide">
            לחלוקת המשימות
          </a>
          <a href="/login">כבר יש לי חשבון</a>
        </div>
      </header>
      <main>
        <Laundry>
          <section className={styles.info}>
            <h2>איך זה עובד?</h2>
            <p>{description}</p>
            <p>
              מתחילים בתכנון השבוע הראשון, נרשמים ומזמינים את שאר בני הבית
              בוואטסאפ. אפשר להירשם גם עם חשבון Google.
            </p>
            <p>
              מסדרים את השבוע לפי החדרים והעומס, שומרים על רצף משימות ומוסיפים
              קיצור דרך למסך הבית בלי להוריד אפליקציה. לקראת פסח יש גם רשימת
              משימות, 25 פריטים לקנייה וספירה לאחור לליל הסדר.
            </p>
            <p>
              ניהול המשימות ורשימת הקניות בחינם. מסלול Plus כולל תכנון שבועי חכם
              וסטטיסטיקות ועולה 19 ₪ בחודש למשק בית.
            </p>
            <a href="/first-week">לתכנון השבוע הראשון</a>
          </section>
          <Faq />
        </Laundry>
      </main>
      <footer className={styles.links}>
        <Link rel="nofollow" href="/dashboard">
          דשבורד
        </Link>
        <Link rel="nofollow" href="/tasks">
          משימות
        </Link>
        <Link rel="nofollow" href="/shopping">
          קניות
        </Link>
        <Link rel="nofollow" href="/weekly">
          שבועי
        </Link>
        <Link rel="nofollow" href="/stats">
          סטטיסטיקות
        </Link>
        {links.map(([href, label]) => (
          <a key={href} href={href}>
            {label}
          </a>
        ))}
        <span>בית בסדר © 2027</span>
      </footer>
    </div>
  );
}
