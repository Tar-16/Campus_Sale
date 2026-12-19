import { Pinned, StickyNote } from '../components/Pinned';
import { Badge, ButtonLink } from '../components/ui';
import { useDemoMode } from '../lib/useDemoMode';

const STEPS = [
  {
    title: 'You buy, and it is reserved',
    body: 'Ordering takes the item off the market. Nobody else can buy it while your order is open.',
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
  const demo = useDemoMode();
  return (
    <div className="space-y-12 py-4 sm:space-y-16 sm:py-10">
      <section className="grid items-center gap-8 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] lg:gap-12">
        <div>
          <p className="eyebrow mb-1.5">Campus noticeboard</p>
          <h1 className="condensed text-5xl leading-[0.95] font-extrabold text-balance sm:text-[68px]">
            The seller gets paid when the item is in your hands.
          </h1>
          <p className="mt-5 max-w-xl text-base leading-normal sm:text-lg">
            Campus Sale is a marketplace for one college. Pay online, meet on campus, and release
            the money only once you have checked what you are buying.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
            <ButtonLink to="/login" variant="accent">
              {demo ? 'Try the demo' : 'Sign in with your college email'}
            </ButtonLink>
            <a
              href="#how-it-works"
              className="inline-flex min-h-11 items-center font-semibold underline decoration-1 underline-offset-4 hover:text-red"
            >
              How it works
            </a>
          </div>
        </div>
        <SampleOrder />
      </section>

      <section id="how-it-works" className="scroll-mt-6">
        <h2 className="condensed border-b-2 border-ink pb-2 text-3xl leading-none font-extrabold tracking-[0.04em]">
          How a purchase works
        </h2>
        <ol className="mt-9 grid gap-x-7 gap-y-9 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((step, i) => (
            <li key={step.title}>
              <Pinned index={i} className="h-full px-5 pt-7 pb-6">
                <span
                  aria-hidden="true"
                  className="grid size-10 place-items-center bg-ink font-semibold text-paper"
                >
                  {i + 1}
                </span>
                <h3 className="condensed mt-3.5 text-2xl leading-[1.05]">{step.title}</h3>
                <p className="mt-2 text-[15px] leading-normal text-muted">{step.body}</p>
              </Pinned>
            </li>
          ))}
        </ol>
      </section>

      <section className="grid gap-7 border-t-2 border-dashed border-edge pt-8 sm:grid-cols-3">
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

      <p className="text-sm text-muted">
        This is a demo build: payments are simulated and no real money moves.
      </p>
    </div>
  );
}

function Fact({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h3 className="condensed text-xl">{title}</h3>
      <p className="mt-2 text-[15px] leading-normal text-muted">{children}</p>
    </div>
  );
}

/** A picture of the moment that matters: money held, code not yet given. */
function SampleOrder() {
  return (
    <div aria-hidden="true">
      <Pinned index={1} className="p-5 pt-7">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="condensed text-[26px] leading-[1.05]">Hero Sprint Pro 26T cycle</p>
            <p className="mt-1 text-sm text-muted">₹4,200 · Meet at Hostel 5</p>
          </div>
          <Badge tone="brand">Held in escrow</Badge>
        </div>
        <StickyNote degrees={-1.2} className="mt-6 px-5 py-5">
          <p className="eyebrow">Your handover code</p>
          <p className="condensed mt-1.5 text-6xl leading-none font-extrabold tracking-[0.14em]">
            482<span className="ml-[0.2em]">916</span>
          </p>
          <p className="mt-2 text-sm">
            Share it only after you have the item. Entering it pays the seller.
          </p>
        </StickyNote>
      </Pinned>
    </div>
  );
}
