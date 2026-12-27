# Min and Max in Array
   smallest = arr[0]
        largest = arr[0]
        
        for num in arr:
            if num < smallest:
                smallest = num 
            elif num > largest:
                largest = num
                
                
        return [smallest,largest]