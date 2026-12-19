// A sample recipe for the offline preview (DEV=1 without ANTHROPIC_API_KEY), shaped like Claude's answer.
export const SAMPLE_RECIPE = {
  title: 'Weeknight Hamburger Stroganoff',
  blurb: 'Creamy, beefy and on the table in 35 minutes. Kids like it over egg noodles; grown-ups like the extra pepper.',
  serves: '4 to 6', time_total: '35 min', time_active: '25 min',
  ingredients: [
    { amount: '12 oz', item: 'wide egg noodles', note: '' },
    { amount: '1 lb', item: 'ground beef', note: '' },
    { amount: '1', item: 'yellow onion', note: 'finely chopped' },
    { amount: '8 oz', item: 'cremini mushrooms', note: 'sliced' },
    { amount: '2 cloves', item: 'garlic', note: 'minced' },
    { amount: '2 tbsp', item: 'unsalted butter', note: '' },
    { amount: '2 tbsp', item: 'all-purpose flour', note: '' },
    { amount: '1½ cups', item: 'beef broth', note: '' },
    { amount: '1 tbsp', item: 'Worcestershire sauce', note: '' },
    { amount: '¾ cup', item: 'sour cream', note: 'at room temperature' },
    { amount: '', item: 'salt and black pepper', note: 'to taste' },
    { amount: '2 tbsp', item: 'fresh parsley', note: 'chopped, optional' },
  ],
  steps: [
    { title: 'Start the noodle water', text: 'Bring a large pot of salted water to a boil for the noodles.', minutes: 0 },
    { title: 'Brown the beef', text: 'In a large skillet over medium-high heat, cook the beef, breaking it up, until no pink remains, about 6 minutes. Spoon off the fat.', minutes: 6 },
    { title: 'Add onion and mushrooms', text: 'Add the butter, onion and mushrooms. Cook, stirring, until the mushrooms are browned and the onion is soft, about 6 minutes. Stir in the garlic for 30 seconds.', minutes: 6 },
    { title: 'Cook the noodles', text: 'Drop the noodles into the boiling water and cook until tender, about 7 minutes. Drain.', minutes: 7 },
    { title: 'Make the sauce', text: 'Sprinkle the flour over the beef and stir for 1 minute. Pour in the broth and Worcestershire and simmer until thickened, about 3 minutes.', minutes: 3 },
    { title: 'Finish with sour cream', text: 'Take the pan off the heat. Stir in the sour cream until smooth. Season with salt and plenty of pepper.', minutes: 0 },
    { title: 'Serve', text: 'Spoon the stroganoff over the noodles and sprinkle with parsley.', minutes: 0 },
  ],
  tips: ['Off the heat keeps the sour cream from curdling.', 'Swap ground turkey for the beef, or use plain Greek yogurt for the sour cream.'],
};

// The offline preview's chat: a question first, then three dishes.
export function sampleChat(turns) {
  const said = (turns || []).filter((t) => t.role === 'user').length;
  if (said <= 1) return { say: 'Sounds good! Do you have rice or pasta to go with it, and how much time do you have?', quick_replies: ['Rice, about 30 min', 'Pasta, an hour', 'Neither, quick please'], options: [] };
  return { say: 'How about one of these?', quick_replies: [], options: [
    { title: 'Chicken and Rice Skillet', blurb: 'One pan, the rice cooks right in the juices.', time: '35 min' },
    { title: 'Weeknight Hamburger Stroganoff', blurb: 'Creamy and kid-friendly over noodles.', time: '35 min' },
    { title: 'Lemon Chicken Soup with Rice', blurb: 'Cozy, bright, and great for leftovers.', time: '45 min' }] };
}
