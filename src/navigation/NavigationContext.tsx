import React, { createContext, useContext } from 'react';

type NavigationContextValue = {
  goBack: () => boolean;
  goForward: () => boolean;
};

const NavigationContext = createContext<NavigationContextValue>({
  goBack: () => false,
  goForward: () => false,
});

export const NavigationProvider = NavigationContext.Provider;

export function useNavigation(): NavigationContextValue {
  return useContext(NavigationContext);
}
