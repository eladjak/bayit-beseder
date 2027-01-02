import styles from "./laundry.module.css";

const FAQ_DATA = [
  {
    id: "free",
    q: "האם האפליקציה בחינם?",
    a: "כן. ניהול המשימות ורשימת הקניות המשותפת חינמיים לגמרי. יש גם מסלול Plus עם יכולות AI (תכנון שבועי חכם, סטטיסטיקה מלאה ועוד) ב-19₪ לחודש למשק בית.",
  },
  {
    id: "pwa",
    q: "האם צריך להוריד אפליקציה מהחנות?",
    a: "לא! בית בסדר עובדת ישר מהדפדפן. אפשר גם להוסיף סמל למסך הבית בטלפון, ואז היא נפתחת כמו כל אפליקציה.",
  },
  {
    id: "sharing",
    q: "איך עובד שיתוף הבית עם הפרטנר/ית?",
    a: "אחרי ההרשמה אפשר לשתף הזמנה לבית בוואטסאפ. מי שמצטרף לבית רואה את המשימות ואת רשימת הקניות המשותפת.",
  },
  {
    id: "privacy",
    q: "מה עם פרטיות? המידע שלנו בטוח?",
    a: "במדיניות הפרטיות שבתחתית הדף אפשר לקרוא אילו נתונים נשמרים ואיך מבקשים למחוק אותם.",
  },
  {
    id: "family",
    q: "האם זה עובד גם למשפחות עם ילדים, ולא רק לזוגות?",
    a: "כן. אפשר לנהל בית לבד, בזוג, עם המשפחה או עם שותפים לדירה.",
  },
];

const schema = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: FAQ_DATA.map(({ q, a }) => ({
    "@type": "Question",
    name: q,
    acceptedAnswer: { "@type": "Answer", text: a },
  })),
};

export function Faq() {
  return (
    <section id="faq" aria-labelledby="faq-title" className={styles.faq}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }}
      />
      <h2 id="faq-title">שאלות נפוצות</h2>
      <dl>
        {FAQ_DATA.map(({ id, q, a }) => (
          <div key={id}>
            <dt>{q}</dt>
            <dd>{a}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
