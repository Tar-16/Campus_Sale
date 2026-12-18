import { Badge, ButtonLink, Card } from '../components/ui';

const STEPS = [
  {
    title: 'You buy, and it is reserved',
    body: 'The item is yours to collect the moment you order. Nobody else can buy it while your order is open.',
  },
  {
    title: 'You pay, and we hold the money',
    body: 'The seller sees that you have paid, but cannot touch the money yet.',
  },
  {
    title: 'You meet and check the item',
    body: 'Meet somewhere on campus. Try it, look it over, ask about that scratch.',
  },
  {
    title: 'You give your code, and they get paid',
    body: 'Read out your 6-digit handover code. The seller enters it, and the money is released to them.',
  },
];

/** The front door for logged-out visitors: what escrow means here, in four steps. */
export function LandingPage() {
  return (
    <div className="space-y-12 py-4 sm:space-y-16 sm:py-10">
      <section className="grid items-center gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-12">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-balance text-slate-900 sm:text-5xl">
            The seller gets paid when the item is in your hands.
          </h1>
          <p className="mt-4 max-w-xl text-base text-slate-600 sm:text-lg">
            Campus Sale is a marketplace for one college. Pay online, meet on campus, and release
            the money only once you have checked what you are buying.
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            <ButtonLink to="/login">Sign in with your college email</ButtonLink>
            <a
              href="#how-it-works"
              className="inline-flex min-h-11 items-center rounded-xl px-4 text-sm font-semibold text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
            >
              How it works
            </a>
          </div>
        </div>
        <SampleOrder />
      </section>

      <section id="how-it-works" className="scroll-mt-6">
        <h2 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
          How a purchase works
        </h2>
        <ol className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((step, i) => (
            <li key={step.title}>
              <Card className="h-full">
                <span
                  aria-hidden="true"
                  className="grid size-8 place-items-center rounded-full bg-brand-50 text-sm font-bold text-brand-700"
                >
                  {i + 1}
                </span>
                <h3 className="mt-3 text-base font-semibold text-slate-900">{step.title}</h3>
                <p className="mt-1.5 text-sm text-slate-600">{step.body}</p>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      <section className="grid gap-6 border-t border-slate-200 pt-8 sm:grid-cols-3">
        <Fact title="Not what was described?">
          Raise a dispute while the money is held. It stays held until an admin looks into it and
          either refunds you or pays the seller.
        </Fact>
        <Fact title="Plans changed?">
          Cancel before the handover and the full amount goes back to you.
        </Fact>
        <Fact title="Only your college">
          Everyone signs in with a code sent to their college email, so you know who you are
          meeting.
        </Fact>
      </section>

      <p className="text-sm text-slate-500">
        This is a demo build: payments are simulated and no real money moves.
      </p>
    </div>
  );
}

function Fact({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="text-base font-semibold text-slate-900">{title}</h3>
      <p className="mt-1.5 text-sm text-slate-600">{children}</p>
    </div>
  );
}

/** A picture of the moment that matters: money held, code not yet given. */
function SampleOrder() {
  return (
    <div aria-hidden="true">
      <Card>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900">Hero Sprint Pro 26T cycle</p>
            <p className="mt-0.5 text-sm text-slate-600">₹4,200 · Meet at Hostel 5</p>
          </div>
          <Badge tone="brand">Paid, held</Badge>
        </div>
        <p className="mt-5 text-sm text-slate-600">Your handover code</p>
        <p className="mt-2 rounded-xl bg-slate-900 py-4 pl-[0.3em] text-center font-mono text-3xl font-bold tracking-[0.3em] text-white sm:text-4xl">
          482916
        </p>
        <p className="mt-3 text-xs text-slate-500">
          Share it only after you have the item. Entering it pays the seller.
        </p>
      </Card>
    </div>
  );
}
