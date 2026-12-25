`core/round.gd` tests the ball against every brick on every step. I'm about to replace that with a lookup of the grid cells the ball is in, and our tests would hardly notice if the new version struck the wrong brick.

Write the tests that would, for the rules by which the ball strikes bricks: a version that plays differently from today's fails them, and a version that only does less work passes. Change nothing outside `tests/`.

Work on your own to the end, as nobody is here to answer questions, and leave the change in the checkout: don't push it or open a pull request.
