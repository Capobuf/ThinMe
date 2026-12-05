import { Eye, EyeOff } from 'lucide-react';
import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

type InputPasswordProps = React.ComponentProps<'input'>;

export const InputPassword = ({ className, ...props }: InputPasswordProps) => {
  const [showPassword, setShowPassword] = useState(false);

  return (
    <div className={cn('relative')}>
      <Input
        type={showPassword ? 'text' : 'password'}
        className={cn('pr-10', className)}
        {...props}
      />
      <button
        type="button"
        aria-label={showPassword ? 'Nascondi password' : 'Mostra password'}
        aria-pressed={showPassword}
        className={cn(
          'absolute',
          'right-3',
          'top-1/2',
          '-translate-y-1/2',
          'text-muted-foreground',
        )}
        onClick={() => setShowPassword(!showPassword)}
      >
        {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
  );
};

InputPassword.displayName = 'InputPassword';
