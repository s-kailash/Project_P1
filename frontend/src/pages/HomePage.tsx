import { useEffect } from 'react';
import { Link } from 'react-router-dom';

const features = [
  {
    number: '01',
    title: 'Incident management',
    description:
      'Create, prioritize, assign, and track incidents through a clear path from first report to resolution.',
  },
  {
    number: '02',
    title: 'Service management',
    description:
      'Organize your services and connect incidents to the systems they affect in one operational view.',
  },
  {
    number: '03',
    title: 'Team collaboration',
    description:
      'Bring engineers, managers, and responders together to share updates and coordinate ownership.',
  },
  {
    number: '04',
    title: 'Real-time updates',
    description: 'Keep every responder in sync as incident details change across the workspace.',
  },
  {
    number: '05',
    title: 'Timeline & audit trail',
    description: 'See what happened, when it happened, and who made each important change.',
  },
  {
    number: '06',
    title: 'Operational insights',
    description: 'Understand incident trends, severity, team workload, and resolution performance.',
  },
];

const workflow = [
  {
    number: '01',
    title: 'Identify',
    description: 'Declare the disruption, set its severity, and capture the details.',
  },
  {
    number: '02',
    title: 'Coordinate',
    description: 'Bring in the right responders and keep decisions in one conversation.',
  },
  {
    number: '03',
    title: 'Resolve',
    description: 'Move from investigation to mitigation with every action documented.',
  },
  {
    number: '04',
    title: 'Learn',
    description: 'Use incident history and analytics to strengthen the next response.',
  },
];

export function HomePage() {
  useEffect(() => {
    const page = document.querySelector<HTMLElement>('.home-page');
    if (!page || !('IntersectionObserver' in window)) return;

    const targets = page.querySelectorAll<HTMLElement>('[data-reveal]');
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.14, rootMargin: '0px 0px -36px 0px' },
    );

    page.classList.add('reveal-enabled');
    targets.forEach((target) => observer.observe(target));
    return () => observer.disconnect();
  }, []);

  return (
    <main className="home-page">
      <header className="home-nav">
        <a className="home-brand" href="#home" aria-label="OpsHub home">
          <span className="home-brand-mark" aria-hidden="true">
            O
          </span>
          <span>OpsHub</span>
        </a>
        <nav className="home-nav-links" aria-label="Home navigation">
          <a href="#features">PLATFORM</a>
          <a href="#workflow">HOW IT WORKS</a>
          <Link to="/register">CREATE ACCOUNT</Link>
        </nav>
        <Link className="home-nav-access" to="/login">
          Access your workspace <span aria-hidden="true">↗</span>
        </Link>
      </header>

      <section className="home-hero" id="home">
        <div className="home-hero-copy" data-reveal>
          <p className="home-eyebrow">
            <span /> Incident & Operations Management Platform
          </p>
          <h1>
            When systems fail,
            <em>every second matters.</em>
          </h1>
          <p className="home-hero-lede">
            Bring your entire incident response workflow into one place. Manage production
            incidents, organize services, coordinate responders, and keep every operational detail
            in view.
          </p>
          <div className="home-hero-actions">
            <Link className="home-button home-button-light" to="/login">
              Access your workspace <span aria-hidden="true">↗</span>
            </Link>
            <a className="home-button home-button-quiet" href="#features">
              Explore features <span aria-hidden="true">↓</span>
            </a>
          </div>
          <div className="home-hero-note">
            <span className="home-note-rule" />
            Clear ownership. Calm response. Better outcomes.
          </div>
        </div>

        <div
          className="home-console-wrap"
          data-reveal
          aria-label="OpsHub incident workspace preview"
        >
          <div className="home-console-orbit home-console-orbit-one" />
          <div className="home-console-orbit home-console-orbit-two" />
          <div className="home-console">
            <div className="home-console-topbar">
              <div className="home-console-brand">
                <span>O</span> OpsHub <small>LIVE WORKSPACE</small>
              </div>
              <span className="home-console-live">
                <i /> LIVE
              </span>
            </div>
            <div className="home-console-heading">
              <div>
                <p>INCIDENT OVERVIEW</p>
                <h2>Operations, in focus.</h2>
              </div>
              <span className="home-console-date">TODAY · 09:42</span>
            </div>
            <div className="home-console-alert">
              <div className="home-alert-symbol">!</div>
              <div className="home-alert-copy">
                <strong>Payment API returning 500s</strong>
                <span>
                  INC-042 <b>·</b> INVESTIGATING <b>·</b> BACKEND
                </span>
              </div>
              <span className="home-alert-severity">P1</span>
            </div>
            <div className="home-console-stats">
              <div>
                <span>OPEN INCIDENTS</span>
                <strong>08</strong>
                <small>across 4 services</small>
              </div>
              <div>
                <span>RESPONDERS</span>
                <strong>12</strong>
                <small>working together</small>
              </div>
              <div>
                <span>MEDIAN MTTR</span>
                <strong>34m</strong>
                <small>last 30 days</small>
              </div>
            </div>
            <div className="home-console-activity">
              <div className="home-activity-heading">
                <span>RESPONSE ACTIVITY</span>
                <span>LAST 60 MIN</span>
              </div>
              <div className="home-activity-line">
                <i />
                <span>Priya joined the incident</span>
                <time>2m</time>
              </div>
              <div className="home-activity-line">
                <i />
                <span>Severity raised to P1</span>
                <time>8m</time>
              </div>
              <div className="home-activity-line">
                <i />
                <span>Payment API assigned to Backend</span>
                <time>14m</time>
              </div>
            </div>
            <div className="home-console-footer">
              <span>ACME / PRODUCTION</span>
              <span>
                ALL SYSTEMS ACCOUNTED FOR <i />
              </span>
            </div>
          </div>
          <div className="home-console-caption">
            <span>01 / INCIDENT RESPONSE</span>
            <span>ONE SHARED PICTURE</span>
          </div>
        </div>
        <a className="home-scroll-cue" href="#features">
          <span /> Scroll to explore
        </a>
      </section>

      <section className="home-features" id="features">
        <div className="home-section-head" data-reveal>
          <p className="home-section-kicker">
            A clearer way through the critical moments <span>01 — 06</span>
          </p>
          <h2>
            Everything your team needs
            <br />
            to stay <em>operational.</em>
          </h2>
          <p className="home-section-intro">
            From the first alert to the final review, bring the people, context, and decisions
            together around the work.
          </p>
        </div>
        <div className="home-feature-grid">
          {features.map((feature) => (
            <article className="home-feature" data-reveal key={feature.number}>
              <span className="home-feature-number">{feature.number}</span>
              <div className="home-feature-line" />
              <h3>{feature.title}</h3>
              <p>{feature.description}</p>
              <span className="home-feature-arrow" aria-hidden="true">
                ↗
              </span>
            </article>
          ))}
        </div>
      </section>

      <section className="home-workflow" id="workflow">
        <div className="home-workflow-intro" data-reveal>
          <p className="home-section-kicker">
            One connected workflow <span>02 / 04</span>
          </p>
          <h2>
            From detection
            <br />
            to <em>resolution.</em>
          </h2>
          <p>
            Keep the response moving. Make the next action clear, and leave a useful record behind.
          </p>
          <Link to="/register" className="home-text-link">
            Start with your team <span aria-hidden="true">↗</span>
          </Link>
        </div>
        <div className="home-workflow-list">
          {workflow.map((step) => (
            <article className="home-workflow-step" data-reveal key={step.number}>
              <span className="home-step-number">{step.number}</span>
              <div>
                <h3>{step.title}</h3>
                <p>{step.description}</p>
              </div>
              <span className="home-step-mark" aria-hidden="true">
                +
              </span>
            </article>
          ))}
        </div>
      </section>

      <section className="home-accountability" data-reveal>
        <div className="home-accountability-stamp" aria-hidden="true">
          <span>ONE WORKSPACE</span>
          <strong>●</strong>
          <span>SHARED CONTEXT</span>
          <strong>●</strong>
          <span>ROLE-BASED ACCESS</span>
        </div>
        <div className="home-accountability-copy">
          <p className="home-section-kicker">Built for organizations</p>
          <h2>
            Designed for
            <br />
            <em>accountability.</em>
          </h2>
          <p>
            Isolated workspaces keep each organization’s operational information together.
            Role-based access helps ensure people see only the information and capabilities
            permitted for them.
          </p>
          <p>
            Whether you are coordinating an engineering team or responding to a critical incident,
            your workspace brings the relevant operational picture into focus.
          </p>
        </div>
      </section>

      <section className="home-final-cta" data-reveal>
        <p className="home-section-kicker">Better visibility. Faster coordination.</p>
        <h2>
          More accountable
          <br />
          <em>operations.</em>
        </h2>
        <p>Keep your engineering operations organized with OpsHub.</p>
        <Link className="home-button home-button-light" to="/login">
          Access your workspace <span aria-hidden="true">↗</span>
        </Link>
      </section>

      <footer className="home-footer">
        <a className="home-brand home-footer-brand" href="#home" aria-label="OpsHub home">
          <span className="home-brand-mark" aria-hidden="true">
            O
          </span>
          <span>OpsHub</span>
        </a>
        <span className="home-footer-note">Incident & Operations Management</span>
        <a className="home-footer-top" href="#home">
          Back to top ↑
        </a>
        <span className="home-footer-copyright">© OpsHub</span>
      </footer>
    </main>
  );
}
