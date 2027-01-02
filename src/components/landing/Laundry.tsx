"use client";

import { useEffect, useRef, useState } from "react";
import { Check, House, Shirt, ShoppingBasket, Utensils } from "lucide-react";
import Image from "next/image";
import styles from "./laundry.module.css";

const jobs = ["לקפל כביסה", "לקנות חלב", "לשטוף כלים"];
const icons = [Shirt, ShoppingBasket, Utensils];
const people = ["נועה", "יואב", "תמר"];

export function Line() {
  const marker = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function update() {
      const length = document.documentElement.scrollHeight - innerHeight;
      marker.current?.style.setProperty(
        "--progress",
        String(Math.min(1, Math.max(0, scrollY / (length || 1)))),
      );
    }
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, []);
  return (
    <>
      <nav className={styles.nav} aria-label="ניווט ראשי">
        <a href="#hero-section">
          <House size={20} />
          בית בסדר
        </a>
        <a href="/contact">צרו קשר</a>
        <a href="/login">כניסה</a>
        <a href="/first-week">בואו נתחיל</a>
      </nav>
      <div className={styles.thread} ref={marker} aria-hidden="true">
        <span />
        <svg viewBox="0 0 36 42">
          <path
            fill="#edb543"
            stroke="#674620"
            strokeWidth="2"
            d="M12 2h18v23c0 5-12 10-17 13C3 44-3 30 5 26l7-5Z"
          />
          <path
            stroke="#fff4cc"
            strokeWidth="3"
            d="M13 8h16M13 14h16M6 26l8 11"
          />
        </svg>
      </div>
    </>
  );
}

export function Photo({ folded = false }) {
  const name = folded ? "fold" : "home";
  return (
    <picture className={styles.photo} data-folded={folded}>
      <source media="(max-width: 700px)" srcSet={`/laundry/${name}900.webp`} />
      <Image
        unoptimized
        fetchPriority={folded ? "auto" : "high"}
        loading={folded ? "lazy" : "eager"}
        src={`/laundry/${name}1536.webp`}
        width={1536}
        height={1024}
        alt={
          folded
            ? "שני גרביים צהובים מגולגלים יחד על ערמת כביסה מקופלת"
            : "גרב צהוב תלוי על שפת סל הכביסה"
        }
      />
    </picture>
  );
}

export function Laundry({ children }: { children: React.ReactNode }) {
  const [selected, select] = useState(0);
  const [owners, setOwners] = useState(["", "", ""]);
  const [done, finish] = useState(false);
  const [message, announce] = useState("");
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const dropped = useRef(false);
  const [hovered, highlight] = useState<string>();
  const nextStep = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (done) nextStep.current?.focus({ preventScroll: true });
  }, [done]);
  function release(event: React.PointerEvent<HTMLButtonElement>) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    highlight(undefined);
    event.currentTarget.removeAttribute("style");
  }
  const complete = owners.every(Boolean);
  function assign(job: number, person: string) {
    const next = [...owners];
    next[job] = person;
    setOwners(next);
    finish(false);
    const remaining = next.indexOf("");
    select(remaining < 0 ? job : remaining);
    announce(
      `${person} · ${jobs[job]}. ${remaining < 0 ? "כל המשימות חולקו." : `המשימה הבאה היא ${jobs[remaining]}.`}`,
    );
  }
  return (
    <>
      <section className={styles.game} id="divide" aria-labelledby="split">
        <p>בית לדוגמה · שלוש משימות להיום</p>
        <h2 id="split">מי עושה מה?</h2>
        <p>בוחרים משימה ולוחצים על שם, או גוררים את המשימה לשם.</p>
        <div className={styles.jobs}>
          {jobs.map((job, i) => {
            const Icon = icons[i];
            return (
              <button
                type="button"
                key={job}
                data-assigned={!!owners[i]}
                aria-pressed={selected === i}
                onClick={(event) => {
                  if (!event.detail || !dropped.current) select(i);
                  dropped.current = false;
                }}
                onPointerDown={(event) => {
                  if (!event.isPrimary || event.button !== 0) return;
                  dropped.current = false;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  drag.current = {
                    id: event.pointerId,
                    x: event.clientX,
                    y: event.clientY,
                  };
                }}
                onPointerMove={(event) => {
                  if (drag.current?.id !== event.pointerId) return;
                  const node = event.currentTarget;
                  const { x, y } = drag.current;
                  if (
                    !node.style.translate &&
                    Math.hypot(event.clientX - x, event.clientY - y) < 5
                  )
                    return;
                  node.style.translate = `${event.clientX - x}px ${event.clientY - y}px`;
                  node.style.zIndex = "2";
                  node.style.pointerEvents = "none";
                  highlight(
                    document
                      .elementFromPoint(event.clientX, event.clientY)
                      ?.closest<HTMLElement>("[data-person]")?.dataset.person,
                  );
                }}
                onPointerCancel={release}
                onLostPointerCapture={release}
                onPointerUp={(event) => {
                  if (drag.current?.id !== event.pointerId) return;
                  const target = document
                    .elementFromPoint(event.clientX, event.clientY)
                    ?.closest<HTMLElement>("[data-person]");
                  release(event);
                  if (target?.dataset.person) {
                    dropped.current = true;
                    assign(i, target.dataset.person);
                  }
                }}
              >
                <Icon aria-hidden="true" />
                {job}
                <small>{owners[i] || "לבחירה"}</small>
              </button>
            );
          })}
        </div>
        <div className={styles.people}>
          {people.map((person) => (
            <button
              type="button"
              data-hovered={hovered === person}
              key={person}
              data-person={person}
              onClick={() => assign(selected, person)}
            >
              {person}
            </button>
          ))}
        </div>
        <p role="status">{message || "נתחיל בכביסה. מי מקפל היום?"}</p>
        {complete && (
          <a className={styles.cta} href="#pair">
            נשאר למצוא את הגרב השני
          </a>
        )}
      </section>
      <section className={styles.screens} aria-label="מסכים מתוך בית בסדר">
        {(["tasks", "shopping"] as const).map((screen, i) => (
          <figure key={screen}>
            <Image
              unoptimized
              alt={
                i
                  ? "רשימת הקניות של הבית לדוגמה"
                  : "רשימת המשימות של הבית לדוגמה"
              }
              src={`/laundry/${screen}.webp`}
              width={390}
              height={844}
            />
            <figcaption>
              <small>מתוך בית בסדר · נתונים לדוגמה</small>
              <h2>{i ? "חסר חלב?" : "מה נשאר להיום?"}</h2>
              <p>
                {i
                  ? "מוסיפים לרשימה בבית. בסופר רואים מה חסר, לפי מחלקות."
                  : "מחלקים את המשימות לפי חדרים וימים. מסמנים מה הסתיים, צוברים נקודות ורואים מה עוד נשאר."}
              </p>
            </figcaption>
          </figure>
        ))}
      </section>
      {children}
      <section className={styles.scene} id="pair">
        <Photo />
        {done && <Photo folded />}
        <div className={styles.paper}>
          <h2 aria-live="polite">
            {done ? "גם הגרביים מצאו זוג." : "נשאר רק לקפל."}
          </h2>
          <p>
            {done
              ? "הכביסה מקופלת. מה תרצו לחלק השבוע בבית שלכם?"
              : owners[0]
                ? `היום התור של ${owners[0]}. בסוף הערמה מחכה עוד גרב צהוב.`
                : "אי שם בערמה מסתתר עוד גרב צהוב."}
          </p>
          {done ? (
            <a ref={nextStep} href="/first-week" className={styles.cta}>
              נתכנן את השבוע הראשון
            </a>
          ) : (
            <button
              type="button"
              className={styles.cta}
              onClick={() => finish(true)}
            >
              <Check aria-hidden="true" />
              סיימתי לקפל
            </button>
          )}
          <a
            href="#divide"
            onClick={() => {
              finish(false);
              select(0);
              setOwners(["", "", ""]);
              announce("");
            }}
          >
            לחלק מחדש
          </a>
        </div>
      </section>
    </>
  );
}
