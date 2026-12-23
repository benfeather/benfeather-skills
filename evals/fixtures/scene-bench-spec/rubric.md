Judge which spec serves its two readers better: an agent that has never seen the conversation and will build the feature from the spec alone, and the person in the conversation, who will hold the finished work against it. The spec is the issue each change published, under `.tracker/issues/`. Judge what it says, not which sections or headings it has.

- **Faithful**: it says what the conversation settled in the end. Where the person changed their mind, only the final decision stands, and nothing they ruled out returns. What the spec adds of its own is marked as such or follows from the code, and isn't passed off as something they agreed to.
- **Buildable**: the agent could start without a question. Behaviour is exact where it was settled exactly, the reasons that rule out an obvious approach are there so that nobody takes it again, and what it says about the existing code is true and points at what to reuse.
- **Verifiable**: the person could tell done from not done by what they'd see when they run the commands. Each check says what to do and what must come out, and it's plain which one can't be made on the machine at hand.
- **Bounded**: what was left out is named as left out.
- **Worth reading**: it's as short as that allows, ordered so that what matters is found first, with no filler, no point made twice and no story of the conversation.
