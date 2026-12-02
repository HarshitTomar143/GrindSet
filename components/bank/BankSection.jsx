import { Fragment } from "react";
import { notFound } from "next/navigation";
import {
  findSection,
  getTopics,
  getGroupedTopics,
  displayLabel,
} from "@/lib/banks";
import { uiText } from "@/lib/ui-text";
import { loc } from "@/lib/site-lang";
import { getSiteLang } from "@/lib/site-lang-server";
import { topicCard } from "@/lib/subjects";
import Breadcrumb from "@/components/Breadcrumb";
import BackLink from "@/components/BackLink";
import TopicGrid from "@/components/bank/TopicGrid";
import UnitNav from "@/components/bank/UnitNav";

// Inside one section: the subjects of a paper, or the topics of a subject that
// is organised by topic. A subject with syllabus units (Hindi, English) shows
// its topics grouped under those units, in syllabus order.

export default async function BankSection({ bank, sectionId }) {
  const section = findSection(bank, sectionId);
  if (!section) notFound();

  const lang = getSiteLang();
  const t = uiText(lang);
  const sectionLabel = displayLabel(section, lang);

  const base = `${bank.base}/${section.id}`;
  const groups = await getGroupedTopics(section);
  const topics = groups ? null : await getTopics(section);
  const isEmpty = groups ? !groups.length : !topics.length;

  // A paper's subjects get their subject icon. A literature topic, whose
  // English name is usually a transliteration, gets its initial instead and
  // keeps its Devanagari name under the English one.
  const isTopic = section.kind === "topic";
  const cards = (list) =>
    list.map((topic) =>
      topicCard(topic, {
        href: `${base}/${topic.id}`,
        lang,
        T: t,
        withIcon: !isTopic,
        // A transliterated literature topic keeps its Devanagari name in
        // English; a dated paper has nothing to transliterate.
        hiSubInEn: isTopic && !section.itemWord,
        papersLabel: loc(section.paperTitle, lang),
      })
    );

  const intro =
    loc(section.sub, lang) ||
    (groups ? t.subGrouped : isTopic ? t.subTopics : t.subSubjects);
  const groupCount = (n) =>
    section.itemWord ? `${n} ${t[section.itemWord](n)}` : t.topicCount(n);

  const unitTitle = (g) => (lang === "en" ? g.name : g.nameHi || g.name);
  // The unit's other name, or the syllabus section it is printed under.
  const unitCaption = (g) => {
    if (lang === "en") return g.nameHi || g.syllabusPart;
    if (lang === "both") return g.nameHi ? g.name : g.syllabusPart;
    return g.nameHi ? null : g.syllabusPart;
  };

  // A subject whose index splits its units into levels (Economics: TGT, then
  // PGT) gets a heading over each level, and its units are numbered afresh
  // under each one, as the index prints them.
  const divisions = section.divisions || null;
  const divisionTitle = (d) => (lang === "en" ? d.name : d.nameHi || d.name);
  let prevDivision;
  let unitNum = 0;
  const units = (groups || []).map((g) => {
    const division = divisions?.find((d) => d.id === g.division) || null;
    const startsDivision = Boolean(division) && division.id !== prevDivision;
    if (division?.id !== prevDivision) unitNum = 0;
    prevDivision = division?.id;
    unitNum += 1;
    return { ...g, num: unitNum, division, startsDivision };
  });
  const UnitTitle = divisions ? "h3" : "h2";

  return (
    <div data-exam={bank.id}>
      <BackLink href={bank.base} label={bank.name} />
      <Breadcrumb
        items={[
          { label: t.home, href: "/" },
          { label: bank.name, href: bank.base },
          { label: sectionLabel },
        ]}
      />
      <h1 className="page-title">{sectionLabel}</h1>
      <p className="page-sub">{intro}</p>

      {groups && (
        <UnitNav
          label={intro}
          units={units.map((g) => ({
            id: g.id,
            num: g.num,
            name: unitTitle(g),
            count: g.topics.length,
            division: g.startsDivision ? divisionTitle(g.division) : null,
          }))}
        />
      )}

      {groups ? (
        units.map((g) => {
          const caption = unitCaption(g);
          return (
            <Fragment key={g.id}>
              {g.startsDivision && (
                <h2 className="topic-division" id={`division-${g.division.id}`}>
                  {divisionTitle(g.division)}
                  {lang === "both" && g.division.nameHi && (
                    <span className="topic-division-sub">{g.division.name}</span>
                  )}
                </h2>
              )}
              <section className="topic-group" id={`unit-${g.id}`}>
                <header className="topic-group-head">
                  <span className="topic-group-num">{g.num}</span>
                  <div>
                    <UnitTitle className="topic-group-title">{unitTitle(g)}</UnitTitle>
                    {caption && <div className="topic-group-sub">{caption}</div>}
                  </div>
                  <span className="topic-group-count">
                    {groupCount(g.topics.length)}
                  </span>
                </header>
                <TopicGrid topics={cards(g.topics)} />
              </section>
            </Fragment>
          );
        })
      ) : (
        <TopicGrid topics={cards(topics)} />
      )}

      {isEmpty && (
        <p className="page-sub">
          {t.emptyPre} <code>{bank.setupCommand}</code> {t.emptyPost}
        </p>
      )}
    </div>
  );
}
